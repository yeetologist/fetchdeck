//! HLS (M3U8) playlist download: manifest parsing, AES-128 segment decryption, segment-level
//! resume, and an optional `ffmpeg` remux of the finished `.ts` to MP4.

use std::collections::HashMap;
use std::ffi::OsString;
use std::io;
use std::path::{Path, PathBuf};
use std::process::Stdio;

use reqwest::header::RANGE;
use tokio::fs::OpenOptions;
use tokio::io::{AsyncSeekExt, AsyncWriteExt};
use tokio::sync::watch;
use tracing::warn;
use url::Url;

use crate::crypto::jd_aes_cbc_decrypt;
use crate::engine::fs_util::{DestinationPlan, finalize_part_file, resolve_destination};
use crate::engine::http::{
    DownloadControl, DownloadError, DownloadOutcome, DownloadProgress, DownloadRequest,
    HttpDownloadEngine, RetryPolicy, apply_headers, emit_progress, is_retryable_error,
    sleep_or_cancel, verify_part_checksum,
};
use crate::engine::throttle::SpeedMeter;

/// Sidecar suffix appended to the `.part` path, holding `segments_done bytes_written`.
const SIDECAR_SUFFIX: &str = ".hls";
/// How many master playlists deep a manifest may nest before we give up.
const MAX_PLAYLIST_DEPTH: usize = 3;

#[derive(Debug, Clone, PartialEq, Eq)]
struct Variant {
    bandwidth: u64,
    resolution: Option<(u32, u32)>,
    uri: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum SegmentKey {
    None,
    Aes128 { uri: String, iv: Option<[u8; 16]> },
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Segment {
    uri: String,
    key: SegmentKey,
    /// Media sequence number, the default AES IV when the key carries none.
    sequence: u64,
    /// Absolute `(start, length)` byte sub-range inside the resource.
    range: Option<(u64, u64)>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct MediaPlaylist {
    init: Option<String>,
    segments: Vec<Segment>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Playlist {
    Master(Vec<Variant>),
    Media(MediaPlaylist),
}

fn hls_err(message: impl Into<String>) -> DownloadError {
    DownloadError::Hls(message.into())
}

fn parse_playlist(body: &str) -> Result<Playlist, DownloadError> {
    let body = body.trim_start_matches('\u{feff}');
    let mut lines = body.lines().map(str::trim).filter(|l| !l.is_empty());
    let Some(header) = lines.next() else {
        return Err(hls_err("playlist is empty"));
    };
    if header != "#EXTM3U" {
        return Err(hls_err("playlist does not start with #EXTM3U"));
    }
    let rest: Vec<&str> = lines.collect();
    if rest.iter().any(|l| l.starts_with("#EXT-X-STREAM-INF:")) {
        return parse_master(&rest).map(Playlist::Master);
    }
    parse_media(&rest).map(Playlist::Media)
}

fn parse_master(lines: &[&str]) -> Result<Vec<Variant>, DownloadError> {
    let mut variants = Vec::new();
    let mut pending: Option<&str> = None;
    for line in lines {
        if let Some(attributes) = line.strip_prefix("#EXT-X-STREAM-INF:") {
            pending = Some(attributes);
        } else if !line.starts_with('#')
            && let Some(attributes) = pending.take()
        {
            let bandwidth = attr(attributes, "BANDWIDTH")
                .map(parse_u64)
                .transpose()?
                .unwrap_or(0);
            variants.push(Variant {
                bandwidth,
                resolution: attr(attributes, "RESOLUTION").and_then(parse_resolution),
                uri: (*line).to_owned(),
            });
        }
    }
    if variants.is_empty() {
        return Err(hls_err("master playlist has no #EXT-X-STREAM-INF variants"));
    }
    Ok(variants)
}

fn parse_resolution(raw: &str) -> Option<(u32, u32)> {
    let (width, height) = raw.trim_matches('"').split_once('x')?;
    Some((width.trim().parse().ok()?, height.trim().parse().ok()?))
}

fn pick_variant(variants: &[Variant]) -> Option<&Variant> {
    let pixels = |v: &Variant| {
        v.resolution
            .map_or(0u64, |(w, h)| u64::from(w) * u64::from(h))
    };
    variants.iter().max_by_key(|v| (v.bandwidth, pixels(v)))
}

fn parse_media(lines: &[&str]) -> Result<MediaPlaylist, DownloadError> {
    let mut playlist = MediaPlaylist::default();
    let mut sequence = 0u64;
    let mut key = SegmentKey::None;
    let mut pending_range: Option<(u64, Option<u64>)> = None;
    let mut range_cursor = 0u64;
    let mut ended = false;
    for line in lines {
        if let Some(value) = line.strip_prefix("#EXT-X-MEDIA-SEQUENCE:") {
            sequence = parse_u64(value)?;
        } else if let Some(attributes) = line.strip_prefix("#EXT-X-KEY:") {
            key = parse_key(attributes)?;
        } else if let Some(attributes) = line.strip_prefix("#EXT-X-MAP:") {
            let uri = attr(attributes, "URI").ok_or_else(|| hls_err("#EXT-X-MAP without URI"))?;
            playlist.init = Some(uri.trim_matches('"').to_owned());
        } else if let Some(value) = line.strip_prefix("#EXT-X-BYTERANGE:") {
            pending_range = Some(parse_byterange(value)?);
        } else if *line == "#EXT-X-ENDLIST" {
            ended = true;
        } else if !line.starts_with('#') {
            let range = pending_range.take().map(|(length, start)| {
                let start = start.unwrap_or(range_cursor);
                range_cursor = start.saturating_add(length);
                (start, length)
            });
            playlist.segments.push(Segment {
                uri: (*line).to_owned(),
                key: key.clone(),
                sequence,
                range,
            });
            sequence = sequence.saturating_add(1);
        }
    }
    if !ended {
        return Err(hls_err(
            "live playlist (no #EXT-X-ENDLIST) is not supported",
        ));
    }
    if playlist.segments.is_empty() {
        return Err(hls_err("media playlist has no segments"));
    }
    Ok(playlist)
}

fn parse_key(attributes: &str) -> Result<SegmentKey, DownloadError> {
    let method = attr(attributes, "METHOD").ok_or_else(|| hls_err("#EXT-X-KEY without METHOD"))?;
    match method.trim_matches('"').to_ascii_uppercase().as_str() {
        "NONE" => Ok(SegmentKey::None),
        "AES-128" => {
            let uri = attr(attributes, "URI").ok_or_else(|| hls_err("AES-128 key without URI"))?;
            let iv = attr(attributes, "IV").map(parse_iv).transpose()?;
            Ok(SegmentKey::Aes128 {
                uri: uri.trim_matches('"').to_owned(),
                iv,
            })
        }
        other => Err(hls_err(format!(
            "unsupported #EXT-X-KEY METHOD={other} (only NONE and AES-128)"
        ))),
    }
}

fn parse_iv(raw: &str) -> Result<[u8; 16], DownloadError> {
    let hex = raw.trim().trim_matches('"').trim_start_matches("0x");
    let digits = hex.strip_prefix("0X").unwrap_or(hex);
    let bytes =
        crate::crypto::base16_decode(digits).map_err(|err| hls_err(format!("bad IV: {err}")))?;
    let mut iv = [0u8; 16];
    if bytes.len() > iv.len() {
        return Err(hls_err(format!("IV is {} bytes, expected 16", bytes.len())));
    }
    let offset = iv.len() - bytes.len();
    iv[offset..].copy_from_slice(&bytes);
    Ok(iv)
}

fn parse_byterange(raw: &str) -> Result<(u64, Option<u64>), DownloadError> {
    let raw = raw.trim().trim_matches('"');
    match raw.split_once('@') {
        Some((length, start)) => Ok((parse_u64(length)?, Some(parse_u64(start)?))),
        None => Ok((parse_u64(raw)?, None)),
    }
}

fn parse_u64(raw: &str) -> Result<u64, DownloadError> {
    raw.trim()
        .trim_matches('"')
        .parse()
        .map_err(|_| hls_err(format!("expected a number, got {raw:?}")))
}

/// Value of `name` in an attribute list (`NAME=value,NAME="quoted value"`).
fn attr<'a>(raw: &'a str, name: &str) -> Option<&'a str> {
    // shortcut: naive comma split, a quoted URI containing a comma would be mis-split
    raw.split(',').find_map(|part| {
        let (key, value) = part.split_once('=')?;
        key.trim().eq_ignore_ascii_case(name).then(|| value.trim())
    })
}

/// IV derived from a media sequence number, big-endian in the last eight bytes.
fn sequence_iv(sequence: u64) -> [u8; 16] {
    let mut iv = [0u8; 16];
    iv[8..].copy_from_slice(&sequence.to_be_bytes());
    iv
}

fn resolve_uri(base: &str, uri: &str) -> Result<String, DownloadError> {
    let base = Url::parse(base).map_err(|err| hls_err(format!("bad playlist URL: {err}")))?;
    base.join(uri)
        .map(|url| url.to_string())
        .map_err(|err| hls_err(format!("bad playlist URI {uri:?}: {err}")))
}

fn absolutize(media: &mut MediaPlaylist, base: &str) -> Result<(), DownloadError> {
    if let Some(init) = media.init.as_mut() {
        *init = resolve_uri(base, init)?;
    }
    for segment in &mut media.segments {
        segment.uri = resolve_uri(base, &segment.uri)?;
        if let SegmentKey::Aes128 { uri, .. } = &mut segment.key {
            *uri = resolve_uri(base, uri)?;
        }
    }
    Ok(())
}

fn decrypt_segment(data: &[u8], key: &[u8; 16], iv: &[u8; 16]) -> Result<Vec<u8>, DownloadError> {
    jd_aes_cbc_decrypt(data, key, iv)
        .map_err(|err| hls_err(format!("AES-128 segment decryption failed: {err}")))
}

fn sidecar_path(part_path: &Path) -> PathBuf {
    let mut os = OsString::from(part_path.as_os_str());
    os.push(SIDECAR_SUFFIX);
    PathBuf::from(os)
}

fn parse_sidecar(text: &str) -> Option<(u64, u64)> {
    let mut parts = text.split_whitespace();
    let done = parts.next()?.parse().ok()?;
    let bytes = parts.next()?.parse().ok()?;
    Some((done, bytes))
}

async fn read_sidecar(part_path: &Path) -> Option<(u64, u64)> {
    tokio::fs::read_to_string(sidecar_path(part_path))
        .await
        .ok()
        .and_then(|text| parse_sidecar(&text))
}

async fn write_sidecar(part_path: &Path, done: u64, bytes: u64) -> io::Result<()> {
    tokio::fs::write(sidecar_path(part_path), format!("{done} {bytes}\n")).await
}

async fn remove_sidecar(part_path: &Path) {
    let _ = tokio::fs::remove_file(sidecar_path(part_path)).await;
}

/// Target name: the plugin's filename with a `.ts` extension when it had none or `.mp4`.
fn hls_filename(request: &DownloadRequest) -> String {
    let name = request
        .filename
        .as_deref()
        .filter(|name| !name.trim().is_empty())
        .map(str::to_owned)
        .or_else(|| {
            Url::parse(&request.url).ok().and_then(|url| {
                url.path_segments()
                    .and_then(Iterator::last)
                    .filter(|seg| !seg.is_empty())
                    .map(str::to_owned)
            })
        })
        .unwrap_or_else(|| "stream.ts".to_owned());
    ts_name(&name)
}

fn ts_name(name: &str) -> String {
    let path = Path::new(name);
    match path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        None => format!("{name}.ts"),
        Some("mp4" | "ts" | "m3u8") => path.with_extension("ts").to_string_lossy().into_owned(),
        Some(_) => name.to_owned(),
    }
}

fn ffmpeg_available() -> bool {
    let exe = format!("ffmpeg{}", std::env::consts::EXE_SUFFIX);
    std::env::var_os("PATH")
        .is_some_and(|path| std::env::split_paths(&path).any(|dir| dir.join(&exe).is_file()))
}

async fn run_ffmpeg(input: &Path, output: &Path) -> io::Result<()> {
    let status = tokio::process::Command::new("ffmpeg")
        .arg("-y")
        .arg("-i")
        .arg(input)
        .args(["-c", "copy", "-bsf:a", "aac_adtstoasc"])
        .arg(output)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .status()
        .await?;
    if status.success() {
        Ok(())
    } else {
        Err(io::Error::other("ffmpeg remux failed"))
    }
}

/// Remuxes `ts` to MP4 when `ffmpeg` is on `PATH`; any failure leaves the `.ts` in place.
async fn maybe_remux(ts: PathBuf) -> (PathBuf, u64) {
    let size = tokio::fs::metadata(&ts).await.map_or(0, |meta| meta.len());
    let is_ts = ts
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("ts"));
    if !is_ts || !ffmpeg_available() {
        return (ts, size);
    }
    let mp4 = ts.with_extension("mp4");
    if run_ffmpeg(&ts, &mp4).await.is_ok()
        && let Ok(meta) = tokio::fs::metadata(&mp4).await
        && meta.len() > 0
    {
        let _ = tokio::fs::remove_file(&ts).await;
        return (mp4, meta.len());
    }
    let _ = tokio::fs::remove_file(&mp4).await;
    warn!(file = %ts.display(), "HLS remux to MP4 failed; keeping the .ts");
    (ts, size)
}

struct SegmentProgress {
    done: u64,
    written: u64,
}

impl HttpDownloadEngine {
    /// Downloads an HLS stream: master playlist selection, AES-128 segments with resume, and an
    /// optional `.ts` -> MP4 remux. The request's `resume_snapshot` is unused; resume state lives
    /// in a `<name>.part.hls` sidecar.
    pub async fn download_hls(
        &self,
        request: DownloadRequest,
        mut control: watch::Receiver<DownloadControl>,
        progress_tx: Option<watch::Sender<DownloadProgress>>,
    ) -> Result<DownloadOutcome, DownloadError> {
        if *control.borrow() == DownloadControl::Cancel {
            return Err(DownloadError::Cancelled);
        }
        let filename = hls_filename(&request);
        let (final_path, part_path) = match resolve_destination(
            &request.destination_dir,
            &filename,
            request.collision_policy,
        )? {
            DestinationPlan::SkipExisting { existing_path } => {
                return Ok(DownloadOutcome::Skipped { existing_path });
            }
            DestinationPlan::WriteTo {
                final_path,
                part_path,
            } => (final_path, part_path),
        };
        let Some(media) = self.fetch_media_playlist(&request, &mut control).await? else {
            return Ok(DownloadOutcome::Paused {
                part_path,
                snapshot: paused_snapshot(),
            });
        };
        if *control.borrow() != DownloadControl::Run {
            return Ok(DownloadOutcome::Paused {
                part_path,
                snapshot: paused_snapshot(),
            });
        }
        let Some(written) = self
            .run_segments(
                &request,
                &media,
                &part_path,
                &mut control,
                progress_tx.as_ref(),
            )
            .await?
        else {
            return Ok(DownloadOutcome::Paused {
                part_path,
                snapshot: paused_snapshot(),
            });
        };
        let checksum = verify_part_checksum(&part_path, request.checksum).await?;
        let policy = request.collision_policy;
        let part = part_path.clone();
        let target = final_path.clone();
        let finalized =
            tokio::task::spawn_blocking(move || finalize_part_file(&part, &target, policy))
                .await
                .map_err(|err| io::Error::other(err.to_string()))??;
        remove_sidecar(&part_path).await;
        emit_progress(progress_tx.as_ref(), written, Some(written), 0, 0, None);
        let (final_path, total_bytes) = maybe_remux(finalized).await;
        Ok(DownloadOutcome::Completed {
            final_path,
            total_bytes,
            checksum,
        })
    }

    /// Fetches and parses the playlist, following master playlists down to the media playlist.
    async fn fetch_media_playlist(
        &self,
        request: &DownloadRequest,
        control: &mut watch::Receiver<DownloadControl>,
    ) -> Result<Option<MediaPlaylist>, DownloadError> {
        let mut url = request.url.clone();
        // shortcut: relative URIs resolve against the playlist URL we asked for, not a redirect
        for _ in 0..MAX_PLAYLIST_DEPTH {
            let Some(body) = self
                .fetch_bytes(&url, &request.headers, None, request.retry_policy, control)
                .await?
            else {
                return Ok(None);
            };
            let text = String::from_utf8_lossy(&body);
            match parse_playlist(&text)? {
                Playlist::Master(variants) => {
                    let variant = pick_variant(&variants)
                        .ok_or_else(|| hls_err("master playlist has no variants"))?;
                    url = resolve_uri(&url, &variant.uri)?;
                }
                Playlist::Media(mut media) => {
                    absolutize(&mut media, &url)?;
                    return Ok(Some(media));
                }
            }
        }
        Err(hls_err("playlist nests too deeply"))
    }

    async fn run_segments(
        &self,
        request: &DownloadRequest,
        media: &MediaPlaylist,
        part_path: &Path,
        control: &mut watch::Receiver<DownloadControl>,
        progress_tx: Option<&watch::Sender<DownloadProgress>>,
    ) -> Result<Option<u64>, DownloadError> {
        let mut file = OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(false)
            .open(part_path)
            .await?;
        let mut state = prepare_part(
            part_path,
            &mut file,
            u64::try_from(media.segments.len()).unwrap_or(u64::MAX),
        )
        .await?;
        let meter = SpeedMeter::new();
        let mut keys: HashMap<String, [u8; 16]> = HashMap::new();
        if state.done == 0
            && let Some(init) = media.init.as_deref()
        {
            let Some(init_bytes) = self
                .fetch_bytes(init, &request.headers, None, request.retry_policy, control)
                .await?
            else {
                return pause_or_cancel(control);
            };
            write_piece(&mut file, &mut state.written, &init_bytes, &meter).await?;
        }
        for (index, segment) in media
            .segments
            .iter()
            .enumerate()
            .skip(usize::try_from(state.done).unwrap_or(0))
        {
            if *control.borrow() != DownloadControl::Run {
                flush_and_save(part_path, &mut file, &state).await?;
                return pause_or_cancel(control);
            }
            let fetched = self
                .fetch_bytes(
                    &segment.uri,
                    &request.headers,
                    segment.range,
                    request.retry_policy,
                    control,
                )
                .await?;
            let Some(data) = fetched else {
                flush_and_save(part_path, &mut file, &state).await?;
                return pause_or_cancel(control);
            };
            let data = self
                .decrypt_if_needed(segment, data, &mut keys, request, control)
                .await?;
            let Some(data) = data else {
                flush_and_save(part_path, &mut file, &state).await?;
                return pause_or_cancel(control);
            };
            self.limiter()
                .acquire(u64::try_from(data.len()).unwrap_or(u64::MAX))
                .await;
            write_piece(&mut file, &mut state.written, &data, &meter).await?;
            state.done = u64::try_from(index).unwrap_or(0).saturating_add(1);
            write_sidecar(part_path, state.done, state.written).await?;
            emit_progress(
                progress_tx,
                state.written,
                None,
                meter.bytes_per_sec(),
                1,
                None,
            );
        }
        file.flush().await?;
        write_sidecar(part_path, state.done, state.written).await?;
        Ok(Some(state.written))
    }

    /// AES-128 decryption for one segment; `None` means the control signal interrupted the fetch.
    async fn decrypt_if_needed(
        &self,
        segment: &Segment,
        data: Vec<u8>,
        keys: &mut HashMap<String, [u8; 16]>,
        request: &DownloadRequest,
        control: &mut watch::Receiver<DownloadControl>,
    ) -> Result<Option<Vec<u8>>, DownloadError> {
        let SegmentKey::Aes128 { uri, iv } = &segment.key else {
            return Ok(Some(data));
        };
        let key = if let Some(key) = keys.get(uri) {
            *key
        } else {
            let Some(fetched) = self
                .fetch_bytes(uri, &request.headers, None, request.retry_policy, control)
                .await?
            else {
                return Ok(None);
            };
            let key = <[u8; 16]>::try_from(fetched.as_slice())
                .map_err(|_| hls_err("AES-128 key is not 16 bytes"))?;
            keys.insert(uri.clone(), key);
            key
        };
        let iv = iv.unwrap_or_else(|| sequence_iv(segment.sequence));
        decrypt_segment(&data, &key, &iv).map(Some)
    }

    /// GETs `url` (optionally a byte sub-range), returning `None` when the control signal
    /// interrupted the transfer.
    async fn fetch_bytes(
        &self,
        url: &str,
        headers: &[(String, String)],
        range: Option<(u64, u64)>,
        policy: RetryPolicy,
        control: &mut watch::Receiver<DownloadControl>,
    ) -> Result<Option<Vec<u8>>, DownloadError> {
        let mut attempt = 0u32;
        loop {
            match self.try_fetch(url, headers, range, control).await {
                Ok(bytes) => return Ok(bytes),
                Err(err) if is_retryable_error(&err) && attempt < policy.max_retries => {
                    let delay = policy.backoff_for_attempt(attempt);
                    attempt = attempt.saturating_add(1);
                    warn!(attempt, ?delay, %err, "HLS request failed; retrying");
                    sleep_or_cancel(delay, control).await?;
                }
                Err(err) => return Err(err),
            }
        }
    }

    async fn try_fetch(
        &self,
        url: &str,
        headers: &[(String, String)],
        range: Option<(u64, u64)>,
        control: &mut watch::Receiver<DownloadControl>,
    ) -> Result<Option<Vec<u8>>, DownloadError> {
        let mut req = apply_headers(self.client().get(url), headers);
        if let Some((start, length)) = range {
            let end = start.saturating_add(length).saturating_sub(1);
            req = req.header(RANGE, format!("bytes={start}-{end}"));
        }
        let resp = req.send().await?;
        let status = resp.status();
        if !status.is_success() {
            return Err(DownloadError::HttpStatus {
                status: status.as_u16(),
                url: resp.url().to_string(),
            });
        }
        tokio::select! {
            biased;
            changed = control.changed() => {
                let _ = changed;
                Ok(None)
            }
            body = resp.bytes() => Ok(Some(body?.to_vec())),
        }
    }
}

fn paused_snapshot() -> crate::engine::byte_map::ByteRangeSnapshot {
    crate::engine::byte_map::ByteRangeSnapshot {
        final_size: None,
        marked_areas: Vec::new(),
    }
}

/// `Ok(None)` for a pause, `Err(Cancelled)` otherwise, after an interrupted segment fetch.
fn pause_or_cancel(
    control: &watch::Receiver<DownloadControl>,
) -> Result<Option<u64>, DownloadError> {
    if *control.borrow() == DownloadControl::Cancel {
        Err(DownloadError::Cancelled)
    } else {
        Ok(None)
    }
}

async fn prepare_part(
    part_path: &Path,
    file: &mut tokio::fs::File,
    segment_count: u64,
) -> Result<SegmentProgress, DownloadError> {
    let actual = file.metadata().await?.len();
    let resume = read_sidecar(part_path)
        .await
        .filter(|&(done, bytes)| done > 0 && done <= segment_count && bytes <= actual)
        .unwrap_or((0, 0));
    file.set_len(resume.1).await?;
    if resume.1 > 0 {
        file.seek(std::io::SeekFrom::Start(resume.1)).await?;
    }
    Ok(SegmentProgress {
        done: resume.0,
        written: resume.1,
    })
}

async fn flush_and_save(
    part_path: &Path,
    file: &mut tokio::fs::File,
    state: &SegmentProgress,
) -> io::Result<()> {
    file.flush().await?;
    write_sidecar(part_path, state.done, state.written).await
}

async fn write_piece(
    file: &mut tokio::fs::File,
    written: &mut u64,
    data: &[u8],
    meter: &SpeedMeter,
) -> Result<(), DownloadError> {
    file.write_all(data).await?;
    *written = written.saturating_add(u64::try_from(data.len()).unwrap_or(u64::MAX));
    meter.record(u64::try_from(data.len()).unwrap_or(0));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::decrypt_segment;
    use super::{
        Playlist, SegmentKey, hls_filename, parse_playlist, parse_sidecar, pick_variant,
        resolve_uri, sequence_iv, sidecar_path, ts_name,
    };
    use crate::engine::byte_map::ByteRangeSnapshot;
    use crate::engine::http::DownloadRequest;

    const MASTER: &str = "\u{feff}#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360
low/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2400000,RESOLUTION=1280x720
high/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2400000,RESOLUTION=1920x1080
top/index.m3u8
";

    fn media(body: &'static str) -> super::MediaPlaylist {
        match parse_playlist(body) {
            Ok(Playlist::Media(media)) => media,
            other => panic!("expected a media playlist, got {other:?}"),
        }
    }

    #[test]
    fn master_playlist_keeps_bandwidth_then_resolution_order() {
        let Ok(Playlist::Master(variants)) = parse_playlist(MASTER) else {
            panic!("expected a master playlist");
        };
        assert_eq!(variants.len(), 3);
        let picked = pick_variant(&variants).expect("a variant");
        assert_eq!(picked.bandwidth, 2_400_000);
        assert_eq!(picked.uri, "top/index.m3u8");
    }

    #[test]
    fn media_playlist_parses_keys_ranges_sequence_and_init() {
        let playlist = media(
            "#EXTM3U
#EXT-X-MEDIA-SEQUENCE:7
#EXT-X-MAP:URI=\"init.mp4\"
#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\",IV=0x0102030405060708090a0b0c0d0e0f10
#EXTINF:4.0,
seg0.ts
#EXT-X-KEY:METHOD=NONE
#EXTINF:4.0,
#EXT-X-BYTERANGE:1000@500
seg1.ts
#EXTINF:4.0,
#EXT-X-BYTERANGE:200
seg2.ts
#EXT-X-ENDLIST
",
        );
        assert_eq!(playlist.init.as_deref(), Some("init.mp4"));
        assert_eq!(playlist.segments.len(), 3);
        assert_eq!(playlist.segments[0].sequence, 7);
        assert_eq!(
            playlist.segments[0].key,
            SegmentKey::Aes128 {
                uri: "key.bin".to_owned(),
                iv: Some([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]),
            }
        );
        assert_eq!(playlist.segments[1].key, SegmentKey::None);
        assert_eq!(playlist.segments[1].range, Some((500, 1000)));
        assert_eq!(playlist.segments[1].sequence, 8);
        assert_eq!(playlist.segments[2].range, Some((1500, 200)));
    }

    #[test]
    fn live_and_unsupported_encryption_playlists_are_rejected() {
        let live = "#EXTM3U\n#EXTINF:4.0,\nseg0.ts\n";
        assert!(parse_playlist(live).is_err());

        let sample_aes = "#EXTM3U
#EXT-X-KEY:METHOD=SAMPLE-AES,URI=\"key.bin\"
#EXTINF:4.0,
seg0.ts
#EXT-X-ENDLIST
";
        let err = parse_playlist(sample_aes).expect_err("SAMPLE-AES must be rejected");
        assert!(err.to_string().contains("SAMPLE-AES"), "{err}");
    }

    #[test]
    fn default_iv_is_the_media_sequence_in_big_endian() {
        assert_eq!(sequence_iv(0), [0u8; 16]);
        let mut expected = [0u8; 16];
        expected[15] = 1;
        assert_eq!(sequence_iv(1), expected);
        expected[14] = 0x01;
        expected[15] = 0x02;
        assert_eq!(sequence_iv(258), expected);
    }

    #[test]
    fn relative_uris_resolve_against_the_playlist_url() {
        assert_eq!(
            resolve_uri("https://cdn.example/a/b/index.m3u8", "../seg/0.ts").expect("join"),
            "https://cdn.example/a/seg/0.ts"
        );
        assert_eq!(
            resolve_uri(
                "https://cdn.example/a/index.m3u8",
                "https://other.example/k"
            )
            .expect("join"),
            "https://other.example/k"
        );
    }

    #[test]
    fn aes128_segments_round_trip() {
        let key = [7u8; 16];
        let iv = sequence_iv(3);
        let plain: Vec<u8> = (0..64u8).map(|value| value.wrapping_mul(3)).collect();
        let cipher =
            crate::crypto::aes128_cbc_encrypt_nopad(&plain, &key, &iv).expect("encrypt segment");
        let decrypted = decrypt_segment(&cipher, &key, &iv).expect("decrypt segment");
        assert_eq!(decrypted, plain);
    }

    #[test]
    fn sidecar_round_trips_and_rejects_garbage() {
        assert_eq!(parse_sidecar("12 4096\n"), Some((12, 4096)));
        assert_eq!(parse_sidecar(""), None);
        assert_eq!(parse_sidecar("12"), None);
        assert_eq!(parse_sidecar("x y"), None);
        assert_eq!(
            sidecar_path(std::path::Path::new("dir/clip.ts.part")),
            std::path::PathBuf::from("dir/clip.ts.part.hls")
        );
    }

    #[test]
    fn output_names_switch_to_ts_only_for_missing_or_mp4_extensions() {
        assert_eq!(ts_name("clip.mp4"), "clip.ts");
        assert_eq!(ts_name("clip"), "clip.ts");
        assert_eq!(ts_name("clip.m3u8"), "clip.ts");
        assert_eq!(ts_name("clip.mkv"), "clip.mkv");

        let mut request = DownloadRequest::new("https://cdn.example/a/b/stream.m3u8", "/tmp");
        assert_eq!(hls_filename(&request), "stream.ts");
        request.filename = Some("Movie.mp4".to_owned());
        assert_eq!(hls_filename(&request), "Movie.ts");
    }

    #[test]
    fn paused_snapshot_carries_no_size() {
        assert_eq!(
            super::paused_snapshot(),
            ByteRangeSnapshot {
                final_size: None,
                marked_areas: Vec::new()
            }
        );
    }

    #[tokio::test]
    async fn resume_truncates_to_the_sidecar_checkpoint() {
        let dir = std::env::temp_dir().join(format!("fetchdeck-hls-resume-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("temp dir");
        let part = dir.join("clip.ts.part");
        std::fs::write(&part, vec![0u8; 100]).expect("part file");
        super::write_sidecar(&part, 2, 40).await.expect("sidecar");

        let mut file = tokio::fs::OpenOptions::new()
            .write(true)
            .open(&part)
            .await
            .expect("open part");
        let state = super::prepare_part(&part, &mut file, 5)
            .await
            .expect("prepare");
        assert_eq!((state.done, state.written), (2, 40));
        assert_eq!(
            tokio::fs::metadata(&part).await.expect("metadata").len(),
            40
        );

        // A checkpoint past the last segment is discarded and the part restarts from zero.
        super::write_sidecar(&part, 9, 40).await.expect("sidecar");
        let state = super::prepare_part(&part, &mut file, 5)
            .await
            .expect("prepare");
        assert_eq!((state.done, state.written), (0, 0));
        assert_eq!(tokio::fs::metadata(&part).await.expect("metadata").len(), 0);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
