use std::io::{self, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::StreamExt;
use reqwest::header::{
    ACCEPT_RANGES, CONTENT_DISPOSITION, CONTENT_LENGTH, CONTENT_RANGE, ETAG, RANGE,
};
use reqwest::{Client, Response, StatusCode};
use thiserror::Error;
use tokio::fs::OpenOptions;
use tokio::io::{AsyncSeekExt, AsyncWriteExt};
use tokio::sync::watch;
use tokio::task::JoinSet;
use tracing::{debug, warn};
use url::Url;

use crate::checksum::{self, ChecksumResult, ChecksumSpec};
use crate::engine::byte_map::{ByteMapError, ByteRangeMap, ByteRangeSnapshot};
use crate::engine::chunk::{ChunkErrorKind, ChunkRange, ChunkScheduler, ChunkSchedulerConfig};
use crate::engine::fs_util::{DestinationPlan, finalize_part_file, resolve_destination};
use crate::engine::throttle::{BandwidthLimiter, SpeedMeter};
use crate::storage::CollisionPolicy;

const DEFAULT_USER_AGENT: &str = concat!("FetchDeck/", env!("CARGO_PKG_VERSION"));
const MIN_SPLIT_BYTES: u64 = 16 * 1024;

#[derive(Debug, Error)]
pub enum DownloadError {
    #[error("HTTP request failed: {0}")]
    Http(#[from] reqwest::Error),
    #[error("unexpected HTTP status {status} for {url}")]
    HttpStatus { status: u16, url: String },
    #[error("filesystem error: {0}")]
    Io(#[from] io::Error),
    #[error("byte range map error: {0}")]
    ByteMap(#[from] ByteMapError),
    #[error("checksum mismatch: expected {expected}, got {actual}")]
    ChecksumMismatch { expected: String, actual: String },
    #[error("download cancelled")]
    Cancelled,
    #[error("download failed after {attempts} attempts: {last_error}")]
    RetriesExhausted { attempts: u32, last_error: String },
    #[error("invalid range response: {0}")]
    InvalidRange(String),
}

/// Live control signal sent to an active download task.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DownloadControl {
    Run,
    Pause,
    Cancel,
}

/// Exponential backoff retry policy for transient HTTP/network failures.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RetryPolicy {
    pub max_retries: u32,
    pub initial_backoff: Duration,
    pub max_backoff: Duration,
}

impl Default for RetryPolicy {
    fn default() -> Self {
        Self {
            max_retries: 3,
            initial_backoff: Duration::from_millis(500),
            max_backoff: Duration::from_secs(15),
        }
    }
}

impl RetryPolicy {
    #[must_use]
    pub fn backoff_for_attempt(&self, attempt: u32) -> Duration {
        let shift = attempt.min(16);
        let mult = 1u32.checked_shl(shift).unwrap_or(u32::MAX);
        self.initial_backoff
            .saturating_mul(mult)
            .min(self.max_backoff)
    }
}

/// Metadata discovered by probing a download URL prior to starting transfer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProbeInfo {
    pub final_url: String,
    pub content_length: Option<u64>,
    pub range_supported: bool,
    pub suggested_filename: Option<String>,
    pub etag: Option<String>,
}

/// Live progress snapshot published via `watch::Sender<DownloadProgress>`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DownloadProgress {
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub speed_bytes_per_sec: u64,
    pub active_chunks: usize,
}

/// Input parameters for a single HTTP/S download execution.
#[derive(Debug, Clone)]
pub struct DownloadRequest {
    pub url: String,
    pub destination_dir: PathBuf,
    pub filename: Option<String>,
    pub max_chunks: usize,
    pub collision_policy: CollisionPolicy,
    pub checksum: Option<ChecksumSpec>,
    pub resume_snapshot: Option<ByteRangeSnapshot>,
    pub retry_policy: RetryPolicy,
    pub headers: Vec<(String, String)>,
    pub scheduler_config: Option<ChunkSchedulerConfig>,
}

impl DownloadRequest {
    #[must_use]
    pub fn new(url: impl Into<String>, destination_dir: impl Into<PathBuf>) -> Self {
        Self {
            url: url.into(),
            destination_dir: destination_dir.into(),
            filename: None,
            max_chunks: 4,
            collision_policy: CollisionPolicy::AutoRename,
            checksum: None,
            resume_snapshot: None,
            retry_policy: RetryPolicy::default(),
            headers: Vec::new(),
            scheduler_config: None,
        }
    }
}

/// Terminal outcome of an `HttpDownloadEngine::download` invocation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DownloadOutcome {
    Completed {
        final_path: PathBuf,
        total_bytes: u64,
        checksum: Option<ChecksumResult>,
    },
    Paused {
        part_path: PathBuf,
        snapshot: ByteRangeSnapshot,
    },
    Skipped {
        existing_path: PathBuf,
    },
}

#[derive(Debug)]
enum ChunkWorkerExit {
    Completed,
    Paused,
    Cancelled,
    FallbackSingleStream,
    Retryable {
        kind: ChunkErrorKind,
        message: String,
    },
    Fatal(DownloadError),
}

/// Multi-chunk HTTP/S download engine with range resume, throttling, retries, and checksums.
#[derive(Debug, Clone)]
pub struct HttpDownloadEngine {
    client: Client,
    limiter: BandwidthLimiter,
}

impl HttpDownloadEngine {
    pub fn new(limiter: BandwidthLimiter) -> Result<Self, DownloadError> {
        let client = Client::builder()
            .user_agent(DEFAULT_USER_AGENT)
            .connect_timeout(Duration::from_secs(30))
            .build()?;
        Ok(Self { client, limiter })
    }

    #[must_use]
    pub const fn with_client(client: Client, limiter: BandwidthLimiter) -> Self {
        Self { client, limiter }
    }

    #[must_use]
    pub const fn limiter(&self) -> &BandwidthLimiter {
        &self.limiter
    }

    /// Probes a URL via `HEAD` (falling back to `GET Range: bytes=0-0`) to determine size,
    /// range support, and suggested filename.
    pub async fn probe(
        &self,
        url: &str,
        headers: &[(String, String)],
    ) -> Result<ProbeInfo, DownloadError> {
        let head_req = apply_headers(self.client.head(url), headers);
        if let Ok(resp) = head_req.send().await {
            if resp.status().is_success() {
                let info = probe_from_head(&resp);
                if info.range_supported && info.content_length.is_some() {
                    return Ok(info);
                }
                if let Ok(ranged) = self.probe_via_range_get(url, headers).await {
                    return Ok(merge_probe_info(info, ranged));
                }
                return Ok(info);
            }
            if !matches!(
                resp.status(),
                StatusCode::METHOD_NOT_ALLOWED
                    | StatusCode::FORBIDDEN
                    | StatusCode::NOT_IMPLEMENTED
                    | StatusCode::BAD_REQUEST
            ) {
                return Err(DownloadError::HttpStatus {
                    status: resp.status().as_u16(),
                    url: resp.url().to_string(),
                });
            }
        }
        self.probe_via_range_get(url, headers).await
    }

    async fn probe_via_range_get(
        &self,
        url: &str,
        headers: &[(String, String)],
    ) -> Result<ProbeInfo, DownloadError> {
        let req = apply_headers(self.client.get(url), headers).header(RANGE, "bytes=0-0");
        let resp = req.send().await?;
        let status = resp.status();
        let final_url = resp.url().to_string();
        if status == StatusCode::PARTIAL_CONTENT {
            let content_length = resp
                .headers()
                .get(CONTENT_RANGE)
                .and_then(|v| v.to_str().ok())
                .and_then(parse_content_range_total)
                .or_else(|| parse_content_length(&resp));
            return Ok(ProbeInfo {
                final_url,
                content_length,
                range_supported: true,
                suggested_filename: extract_content_disposition_filename(&resp),
                etag: extract_etag(&resp),
            });
        }
        if status.is_success() {
            return Ok(ProbeInfo {
                final_url,
                content_length: parse_content_length(&resp),
                range_supported: false,
                suggested_filename: extract_content_disposition_filename(&resp),
                etag: extract_etag(&resp),
            });
        }
        Err(DownloadError::HttpStatus {
            status: status.as_u16(),
            url: final_url,
        })
    }

    /// Executes a download with multi-chunk concurrency, throttling, pause/resume, retries,
    /// post-download checksum verification, and atomic `.part` finalization.
    pub async fn download(
        &self,
        request: DownloadRequest,
        mut control: watch::Receiver<DownloadControl>,
        progress_tx: Option<watch::Sender<DownloadProgress>>,
    ) -> Result<DownloadOutcome, DownloadError> {
        if *control.borrow() == DownloadControl::Cancel {
            return Err(DownloadError::Cancelled);
        }

        let probe = self
            .probe_with_retries(
                &request.url,
                &request.headers,
                request.retry_policy,
                &mut control,
            )
            .await?;

        let filename = resolve_filename(&request, &probe);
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

        if *control.borrow() == DownloadControl::Pause {
            let snap = request.resume_snapshot.unwrap_or(ByteRangeSnapshot {
                final_size: probe.content_length,
                marked_areas: Vec::new(),
            });
            return Ok(DownloadOutcome::Paused {
                part_path,
                snapshot: snap,
            });
        }

        let byte_map = init_byte_map(
            request.resume_snapshot.as_ref(),
            &part_path,
            probe.content_length,
            probe.range_supported,
        )?;
        let shared_map = Arc::new(Mutex::new(byte_map));
        let meter = SpeedMeter::new();

        prepare_part_file(&part_path, probe.content_length).await?;

        if probe.content_length != Some(0)
            && let Some(paused) = self
                .execute_transfer(
                    &request,
                    &probe,
                    &part_path,
                    Arc::clone(&shared_map),
                    meter.clone(),
                    &mut control,
                    progress_tx.as_ref(),
                )
                .await?
        {
            return Ok(paused);
        }

        finalize_download(
            &part_path,
            &final_path,
            &shared_map,
            &meter,
            request.checksum,
            request.collision_policy,
            progress_tx.as_ref(),
        )
        .await
    }

    #[expect(clippy::too_many_arguments)]
    async fn execute_transfer(
        &self,
        request: &DownloadRequest,
        probe: &ProbeInfo,
        part_path: &Path,
        shared_map: Arc<Mutex<ByteRangeMap>>,
        meter: SpeedMeter,
        control: &mut watch::Receiver<DownloadControl>,
        progress_tx: Option<&watch::Sender<DownloadProgress>>,
    ) -> Result<Option<DownloadOutcome>, DownloadError> {
        let use_multi =
            probe.range_supported && probe.content_length.is_some() && request.max_chunks > 1;
        if use_multi {
            self.run_multi_chunk(
                request,
                probe,
                part_path,
                shared_map,
                meter,
                control,
                progress_tx,
            )
            .await
        } else {
            self.run_single_stream(
                request,
                probe,
                part_path,
                shared_map,
                meter,
                control,
                progress_tx,
            )
            .await
        }
    }

    async fn probe_with_retries(
        &self,
        url: &str,
        headers: &[(String, String)],
        policy: RetryPolicy,
        control: &mut watch::Receiver<DownloadControl>,
    ) -> Result<ProbeInfo, DownloadError> {
        let mut attempt = 0u32;
        loop {
            match self.probe(url, headers).await {
                Ok(info) => return Ok(info),
                Err(err) if is_retryable_error(&err) && attempt < policy.max_retries => {
                    let delay = policy.backoff_for_attempt(attempt);
                    attempt += 1;
                    warn!(attempt, ?delay, %err, "probe failed; retrying");
                    sleep_or_cancel(delay, control).await?;
                }
                Err(err) if attempt > 0 => {
                    return Err(DownloadError::RetriesExhausted {
                        attempts: attempt + 1,
                        last_error: err.to_string(),
                    });
                }
                Err(err) => return Err(err),
            }
        }
    }

    #[expect(clippy::too_many_arguments)]
    async fn run_multi_chunk(
        &self,
        request: &DownloadRequest,
        probe: &ProbeInfo,
        part_path: &Path,
        shared_map: Arc<Mutex<ByteRangeMap>>,
        meter: SpeedMeter,
        control: &mut watch::Receiver<DownloadControl>,
        progress_tx: Option<&watch::Sender<DownloadProgress>>,
    ) -> Result<Option<DownloadOutcome>, DownloadError> {
        let base_cfg = request.scheduler_config.unwrap_or(ChunkSchedulerConfig {
            max_chunks: request.max_chunks.max(1),
            ..ChunkSchedulerConfig::default()
        });
        let mut scheduler = ChunkScheduler::new(base_cfg);
        let mut attempt = 0u32;

        loop {
            let ranges = {
                let guard = shared_map
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner);
                if guard.is_complete() {
                    return Ok(None);
                }
                partition_unmarked(&guard, scheduler.config().max_chunks.max(1))
            };
            if ranges.is_empty() {
                return Ok(None);
            }

            let active_count = ranges.len();
            let mut join_set = JoinSet::new();
            for range in ranges {
                let ctx = ChunkWorkerCtx {
                    client: self.client.clone(),
                    limiter: self.limiter.clone(),
                    url: probe.final_url.clone(),
                    headers: request.headers.clone(),
                    part_path: part_path.to_path_buf(),
                    shared_map: Arc::clone(&shared_map),
                    meter: meter.clone(),
                    control: control.clone(),
                    progress_tx: progress_tx.cloned(),
                    active_chunks: active_count,
                };
                join_set.spawn(async move { run_chunk_worker(ctx, range).await });
            }

            let summary = collect_chunk_results(join_set).await;

            if summary.cancelled || *control.borrow() == DownloadControl::Cancel {
                return Err(DownloadError::Cancelled);
            }
            if summary.paused || *control.borrow() == DownloadControl::Pause {
                let snapshot = shared_map
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner)
                    .snapshot();
                return Ok(Some(DownloadOutcome::Paused {
                    part_path: part_path.to_path_buf(),
                    snapshot,
                }));
            }
            if summary.fallback_single {
                debug!("server ignored Range header; falling back to single-stream download");
                {
                    let mut guard = shared_map
                        .lock()
                        .unwrap_or_else(std::sync::PoisonError::into_inner);
                    guard.reset();
                    guard.set_final_size(probe.content_length);
                }
                return self
                    .run_single_stream(
                        request,
                        probe,
                        part_path,
                        shared_map,
                        meter,
                        control,
                        progress_tx,
                    )
                    .await;
            }
            if let Some(err) = summary.fatal_err {
                return Err(err);
            }
            if let Some((kind, message)) = summary.retryable_err {
                if attempt >= request.retry_policy.max_retries {
                    return Err(DownloadError::RetriesExhausted {
                        attempts: attempt + 1,
                        last_error: message,
                    });
                }
                let reduced = active_count.saturating_sub(1).max(1);
                scheduler.reduce_max_chunks_on_error(kind, reduced);
                let delay = request.retry_policy.backoff_for_attempt(attempt);
                attempt += 1;
                warn!(attempt, ?delay, %message, "chunk failed; retrying remaining ranges");
                sleep_or_cancel(delay, control).await?;
                continue;
            }

            if shared_map
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .is_complete()
            {
                return Ok(None);
            }
        }
    }

    #[expect(clippy::too_many_arguments)]
    async fn run_single_stream(
        &self,
        request: &DownloadRequest,
        probe: &ProbeInfo,
        part_path: &Path,
        shared_map: Arc<Mutex<ByteRangeMap>>,
        meter: SpeedMeter,
        control: &mut watch::Receiver<DownloadControl>,
        progress_tx: Option<&watch::Sender<DownloadProgress>>,
    ) -> Result<Option<DownloadOutcome>, DownloadError> {
        let mut attempt = 0u32;
        loop {
            let resume_from = next_single_resume_offset(&shared_map, probe.range_supported);
            let Some(resp) = self
                .open_single_response(
                    &probe.final_url,
                    &request.headers,
                    probe.range_supported,
                    resume_from,
                    request.retry_policy,
                    &mut attempt,
                    control,
                )
                .await?
            else {
                continue;
            };

            let write_offset =
                resolve_single_write_offset(&resp, resume_from, probe.content_length, &shared_map);
            let mut file = OpenOptions::new()
                .create(true)
                .write(true)
                .truncate(write_offset == 0)
                .open(part_path)
                .await?;
            if write_offset > 0 {
                file.seek(SeekFrom::Start(write_offset)).await?;
            }

            let step = stream_single_body(
                resp,
                &mut file,
                write_offset,
                &self.limiter,
                &shared_map,
                &meter,
                control,
                progress_tx,
                request.retry_policy,
                &mut attempt,
            )
            .await?;

            match step {
                SingleStep::Paused => {
                    let snapshot = shared_map
                        .lock()
                        .unwrap_or_else(std::sync::PoisonError::into_inner)
                        .snapshot();
                    return Ok(Some(DownloadOutcome::Paused {
                        part_path: part_path.to_path_buf(),
                        snapshot,
                    }));
                }
                SingleStep::Retry => {}
                SingleStep::Eof(cursor) => {
                    let finished = {
                        let mut guard = shared_map
                            .lock()
                            .unwrap_or_else(std::sync::PoisonError::into_inner);
                        if guard.final_size().is_none() {
                            guard.set_final_size(Some(cursor));
                        }
                        guard.is_complete()
                    };
                    if finished {
                        return Ok(None);
                    }
                }
            }
        }
    }

    #[expect(clippy::too_many_arguments)]
    async fn open_single_response(
        &self,
        url: &str,
        headers: &[(String, String)],
        range_supported: bool,
        resume_from: u64,
        retry_policy: RetryPolicy,
        attempt: &mut u32,
        control: &mut watch::Receiver<DownloadControl>,
    ) -> Result<Option<Response>, DownloadError> {
        let mut req_builder = apply_headers(self.client.get(url), headers);
        if range_supported && resume_from > 0 {
            req_builder = req_builder.header(RANGE, format!("bytes={resume_from}-"));
        }

        let resp = match req_builder.send().await {
            Ok(r) => r,
            Err(err) if is_retryable_reqwest(&err) && *attempt < retry_policy.max_retries => {
                let delay = retry_policy.backoff_for_attempt(*attempt);
                *attempt += 1;
                sleep_or_cancel(delay, control).await?;
                return Ok(None);
            }
            Err(err) => return Err(DownloadError::Http(err)),
        };

        let status = resp.status();
        if is_retryable_status(status) && *attempt < retry_policy.max_retries {
            let delay = retry_policy.backoff_for_attempt(*attempt);
            *attempt += 1;
            sleep_or_cancel(delay, control).await?;
            return Ok(None);
        }
        if !status.is_success() {
            return Err(DownloadError::HttpStatus {
                status: status.as_u16(),
                url: resp.url().to_string(),
            });
        }
        Ok(Some(resp))
    }
}

#[derive(Default)]
struct ChunkBatchSummary {
    paused: bool,
    cancelled: bool,
    fallback_single: bool,
    retryable_err: Option<(ChunkErrorKind, String)>,
    fatal_err: Option<DownloadError>,
}

async fn collect_chunk_results(mut join_set: JoinSet<ChunkWorkerExit>) -> ChunkBatchSummary {
    let mut summary = ChunkBatchSummary::default();
    while let Some(res) = join_set.join_next().await {
        match res {
            Ok(ChunkWorkerExit::Completed) => {}
            Ok(ChunkWorkerExit::Paused) => summary.paused = true,
            Ok(ChunkWorkerExit::Cancelled) => summary.cancelled = true,
            Ok(ChunkWorkerExit::FallbackSingleStream) => summary.fallback_single = true,
            Ok(ChunkWorkerExit::Retryable { kind, message }) => {
                summary.retryable_err.get_or_insert((kind, message));
            }
            Ok(ChunkWorkerExit::Fatal(err)) => {
                summary.fatal_err.get_or_insert(err);
            }
            Err(join_err) => {
                summary
                    .fatal_err
                    .get_or_insert(DownloadError::Io(io::Error::other(join_err.to_string())));
            }
        }
    }
    summary
}

enum SingleStep {
    Eof(u64),
    Paused,
    Retry,
}

fn next_single_resume_offset(shared_map: &Mutex<ByteRangeMap>, range_supported: bool) -> u64 {
    if !range_supported {
        return 0;
    }
    shared_map
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .unmarked_areas()
        .first()
        .map_or(0, ChunkRange::from)
}

fn resolve_single_write_offset(
    resp: &Response,
    resume_from: u64,
    probe_len: Option<u64>,
    shared_map: &Mutex<ByteRangeMap>,
) -> u64 {
    if resp.status() == StatusCode::PARTIAL_CONTENT {
        return resume_from;
    }
    if resume_from > 0 {
        let mut guard = shared_map
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        guard.reset();
        guard.set_final_size(parse_content_length(resp).or(probe_len));
    }
    0
}

#[expect(clippy::too_many_arguments)]
async fn stream_single_body(
    resp: Response,
    file: &mut tokio::fs::File,
    start_offset: u64,
    limiter: &BandwidthLimiter,
    shared_map: &Mutex<ByteRangeMap>,
    meter: &SpeedMeter,
    control: &mut watch::Receiver<DownloadControl>,
    progress_tx: Option<&watch::Sender<DownloadProgress>>,
    retry_policy: RetryPolicy,
    attempt: &mut u32,
) -> Result<SingleStep, DownloadError> {
    let mut cursor = start_offset;
    let mut stream = resp.bytes_stream();
    loop {
        let next_chunk = tokio::select! {
            biased;
            changed = control.changed() => {
                if changed.is_ok() {
                    let state = *control.borrow();
                    match state {
                        DownloadControl::Cancel => return Err(DownloadError::Cancelled),
                        DownloadControl::Pause => {
                            file.flush().await?;
                            return Ok(SingleStep::Paused);
                        }
                        DownloadControl::Run => continue,
                    }
                }
                continue;
            }
            item = stream.next() => item,
        };

        let Some(chunk_res) = next_chunk else {
            file.flush().await?;
            return Ok(SingleStep::Eof(cursor));
        };
        let bytes = match chunk_res {
            Ok(b) => b,
            Err(err) if is_retryable_reqwest(&err) && *attempt < retry_policy.max_retries => {
                file.flush().await?;
                let delay = retry_policy.backoff_for_attempt(*attempt);
                *attempt += 1;
                sleep_or_cancel(delay, control).await?;
                return Ok(SingleStep::Retry);
            }
            Err(err) => return Err(DownloadError::Http(err)),
        };
        if bytes.is_empty() {
            continue;
        }
        let len = bytes.len() as u64;
        limiter.acquire(len).await;
        file.write_all(&bytes).await?;
        let (downloaded, total) = {
            let mut guard = shared_map
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            guard.mark(cursor, len)?;
            (guard.marked_bytes(), guard.final_size())
        };
        cursor = cursor.saturating_add(len);
        meter.record(len);
        emit_progress(progress_tx, downloaded, total, meter.bytes_per_sec(), 1);
    }
}

async fn finalize_download(
    part_path: &Path,
    final_path: &Path,
    shared_map: &Mutex<ByteRangeMap>,
    meter: &SpeedMeter,
    checksum_spec: Option<ChecksumSpec>,
    collision_policy: CollisionPolicy,
    progress_tx: Option<&watch::Sender<DownloadProgress>>,
) -> Result<DownloadOutcome, DownloadError> {
    let total_bytes = {
        let guard = shared_map
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        guard.final_size().unwrap_or_else(|| guard.marked_bytes())
    };

    let checksum = verify_part_checksum(part_path, checksum_spec).await?;

    let part_clone = part_path.to_path_buf();
    let target_clone = final_path.to_path_buf();
    let resolved_final = tokio::task::spawn_blocking(move || {
        finalize_part_file(&part_clone, &target_clone, collision_policy)
    })
    .await
    .map_err(|err| io::Error::other(err.to_string()))??;

    emit_progress(
        progress_tx,
        total_bytes,
        Some(total_bytes),
        meter.bytes_per_sec(),
        0,
    );

    Ok(DownloadOutcome::Completed {
        final_path: resolved_final,
        total_bytes,
        checksum,
    })
}

struct ChunkWorkerCtx {
    client: Client,
    limiter: BandwidthLimiter,
    url: String,
    headers: Vec<(String, String)>,
    part_path: PathBuf,
    shared_map: Arc<Mutex<ByteRangeMap>>,
    meter: SpeedMeter,
    control: watch::Receiver<DownloadControl>,
    progress_tx: Option<watch::Sender<DownloadProgress>>,
    active_chunks: usize,
}

async fn run_chunk_worker(mut ctx: ChunkWorkerCtx, range: ChunkRange) -> ChunkWorkerExit {
    match *ctx.control.borrow() {
        DownloadControl::Cancel => return ChunkWorkerExit::Cancelled,
        DownloadControl::Pause => return ChunkWorkerExit::Paused,
        DownloadControl::Run => {}
    }

    let resp = match open_chunk_response(&ctx, &range).await {
        Ok(r) => r,
        Err(exit) => return exit,
    };

    let mut file = match OpenOptions::new().write(true).open(&ctx.part_path).await {
        Ok(f) => f,
        Err(err) => return ChunkWorkerExit::Fatal(DownloadError::Io(err)),
    };
    let mut cursor = range.from();
    let end_inclusive = range.to();
    if let Err(err) = file.seek(SeekFrom::Start(cursor)).await {
        return ChunkWorkerExit::Fatal(DownloadError::Io(err));
    }

    let mut stream = resp.bytes_stream();
    loop {
        let next_chunk = tokio::select! {
            biased;
            changed = ctx.control.changed() => {
                if changed.is_ok() {
                    let state = *ctx.control.borrow();
                    match state {
                        DownloadControl::Cancel => return ChunkWorkerExit::Cancelled,
                        DownloadControl::Pause => {
                            let _ = file.flush().await;
                            return ChunkWorkerExit::Paused;
                        }
                        DownloadControl::Run => continue,
                    }
                }
                continue;
            }
            item = stream.next() => item,
        };

        let Some(item) = next_chunk else {
            break;
        };
        let bytes = match item {
            Ok(b) => b,
            Err(err) if is_retryable_reqwest(&err) => {
                let _ = file.flush().await;
                return ChunkWorkerExit::Retryable {
                    kind: ChunkErrorKind::Downloading,
                    message: err.to_string(),
                };
            }
            Err(err) => return ChunkWorkerExit::Fatal(DownloadError::Http(err)),
        };
        let Some(allowed_len) = bounded_write_len(cursor, end_inclusive, bytes.len()) else {
            break;
        };
        if allowed_len == 0 {
            continue;
        }
        if let Some(exit) =
            write_chunk_slice(&ctx, &mut file, &bytes[..allowed_len], &mut cursor).await
        {
            return exit;
        }
        if let Some(end) = end_inclusive
            && cursor > end
        {
            break;
        }
    }

    if let Err(err) = file.flush().await {
        return ChunkWorkerExit::Fatal(DownloadError::Io(err));
    }
    ChunkWorkerExit::Completed
}

async fn open_chunk_response(
    ctx: &ChunkWorkerCtx,
    range: &ChunkRange,
) -> Result<Response, ChunkWorkerExit> {
    let range_header = range.range_header(false);
    let req = apply_headers(ctx.client.get(&ctx.url), &ctx.headers).header(RANGE, range_header);
    let resp = match req.send().await {
        Ok(r) => r,
        Err(err) if is_retryable_reqwest(&err) => {
            return Err(ChunkWorkerExit::Retryable {
                kind: ChunkErrorKind::Connecting,
                message: err.to_string(),
            });
        }
        Err(err) => return Err(ChunkWorkerExit::Fatal(DownloadError::Http(err))),
    };

    let status = resp.status();
    if status == StatusCode::OK {
        return Err(ChunkWorkerExit::FallbackSingleStream);
    }
    if is_retryable_status(status) {
        return Err(ChunkWorkerExit::Retryable {
            kind: ChunkErrorKind::Downloading,
            message: format!("HTTP {}", status.as_u16()),
        });
    }
    if status != StatusCode::PARTIAL_CONTENT {
        return Err(ChunkWorkerExit::Fatal(DownloadError::HttpStatus {
            status: status.as_u16(),
            url: resp.url().to_string(),
        }));
    }
    Ok(resp)
}

fn bounded_write_len(cursor: u64, end_inclusive: Option<u64>, available: usize) -> Option<usize> {
    if available == 0 {
        return Some(0);
    }
    match end_inclusive {
        Some(end) if cursor > end => None,
        Some(end) => {
            let remaining = end - cursor + 1;
            #[expect(clippy::cast_possible_truncation)]
            Some(remaining.min(available as u64) as usize)
        }
        None => Some(available),
    }
}

async fn write_chunk_slice(
    ctx: &ChunkWorkerCtx,
    file: &mut tokio::fs::File,
    slice: &[u8],
    cursor: &mut u64,
) -> Option<ChunkWorkerExit> {
    let len_u64 = slice.len() as u64;
    ctx.limiter.acquire(len_u64).await;
    if let Err(err) = file.write_all(slice).await {
        return Some(ChunkWorkerExit::Fatal(DownloadError::Io(err)));
    }
    let mark_res = {
        let mut guard = ctx
            .shared_map
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        guard
            .mark(*cursor, len_u64)
            .map(|_| (guard.marked_bytes(), guard.final_size()))
    };
    match mark_res {
        Ok((downloaded, total)) => {
            *cursor = cursor.saturating_add(len_u64);
            ctx.meter.record(len_u64);
            emit_progress(
                ctx.progress_tx.as_ref(),
                downloaded,
                total,
                ctx.meter.bytes_per_sec(),
                ctx.active_chunks,
            );
            None
        }
        Err(err) => Some(ChunkWorkerExit::Fatal(DownloadError::ByteMap(err))),
    }
}

/// Splits unmarked areas into up to `max_chunks` disjoint `ChunkRange`s for parallel workers.
fn partition_unmarked(map: &ByteRangeMap, max_chunks: usize) -> Vec<ChunkRange> {
    let mut areas = map.unmarked_areas();
    if areas.is_empty() || max_chunks <= 1 {
        return areas.into_iter().take(1).collect();
    }

    while areas.len() < max_chunks {
        let Some((idx, area_len)) = areas
            .iter()
            .enumerate()
            .filter_map(|(i, r)| r.length().map(|len| (i, len)))
            .max_by_key(|&(_, len)| len)
        else {
            break;
        };
        if area_len < MIN_SPLIT_BYTES * 2 {
            break;
        }
        let target = areas.remove(idx);
        let Some(end) = target.to() else {
            areas.push(target);
            break;
        };
        let half = area_len / 2;
        let mid_end = target.from() + half - 1;
        let right_start = mid_end + 1;
        if let (Ok(left), Ok(right)) = (
            ChunkRange::new(target.from(), Some(mid_end)),
            ChunkRange::new(right_start, Some(end)),
        ) {
            areas.push(left);
            areas.push(right);
        } else {
            areas.push(target);
            break;
        }
    }

    areas.sort_by_key(ChunkRange::from);
    areas.truncate(max_chunks);
    areas
}

fn init_byte_map(
    resume_snapshot: Option<&ByteRangeSnapshot>,
    part_path: &Path,
    content_length: Option<u64>,
    range_supported: bool,
) -> Result<ByteRangeMap, DownloadError> {
    if range_supported
        && part_path.exists()
        && let Some(snap) = resume_snapshot
    {
        let size_matches = match (snap.final_size, content_length) {
            (Some(a), Some(b)) => a == b,
            _ => true,
        };
        if size_matches {
            let mut map = ByteRangeMap::from_snapshot(snap)?;
            if map.final_size().is_none() {
                map.set_final_size(content_length);
            }
            return Ok(map);
        }
    }
    Ok(content_length.map_or_else(ByteRangeMap::new, ByteRangeMap::with_final_size))
}

async fn prepare_part_file(part_path: &Path, content_length: Option<u64>) -> io::Result<()> {
    let file = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(false)
        .open(part_path)
        .await?;
    if let Some(len) = content_length {
        let current = file.metadata().await?.len();
        if current != len {
            file.set_len(len).await?;
        }
    }
    Ok(())
}

async fn verify_part_checksum(
    part_path: &Path,
    spec: Option<ChecksumSpec>,
) -> Result<Option<ChecksumResult>, DownloadError> {
    let Some(spec) = spec else {
        return Ok(None);
    };
    if spec.is_none() {
        return Ok(None);
    }
    let path = part_path.to_path_buf();
    let result = tokio::task::spawn_blocking(move || -> io::Result<ChecksumResult> {
        let mut reader = std::fs::File::open(&path)?;
        checksum::verify_reader(spec, &mut reader)
    })
    .await
    .map_err(|err| io::Error::other(err.to_string()))??;

    if !result.matches() {
        return Err(DownloadError::ChecksumMismatch {
            expected: result.spec.hash().to_owned(),
            actual: result.actual_hex,
        });
    }
    Ok(Some(result))
}

async fn sleep_or_cancel(
    delay: Duration,
    control: &mut watch::Receiver<DownloadControl>,
) -> Result<(), DownloadError> {
    tokio::select! {
        biased;
        changed = control.changed() => {
            if changed.is_ok() && *control.borrow() == DownloadControl::Cancel {
                return Err(DownloadError::Cancelled);
            }
            Ok(())
        }
        () = tokio::time::sleep(delay) => Ok(()),
    }
}

fn apply_headers(
    mut builder: reqwest::RequestBuilder,
    headers: &[(String, String)],
) -> reqwest::RequestBuilder {
    for (k, v) in headers {
        builder = builder.header(k.as_str(), v.as_str());
    }
    builder
}

fn probe_from_head(resp: &Response) -> ProbeInfo {
    let range_supported = resp
        .headers()
        .get(ACCEPT_RANGES)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.eq_ignore_ascii_case("bytes"));
    ProbeInfo {
        final_url: resp.url().to_string(),
        content_length: parse_content_length(resp),
        range_supported,
        suggested_filename: extract_content_disposition_filename(resp),
        etag: extract_etag(resp),
    }
}

fn merge_probe_info(head: ProbeInfo, ranged: ProbeInfo) -> ProbeInfo {
    ProbeInfo {
        final_url: ranged.final_url,
        content_length: ranged.content_length.or(head.content_length),
        range_supported: ranged.range_supported || head.range_supported,
        suggested_filename: ranged.suggested_filename.or(head.suggested_filename),
        etag: ranged.etag.or(head.etag),
    }
}

fn parse_content_length(resp: &Response) -> Option<u64> {
    resp.headers()
        .get(CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse::<u64>().ok())
}

fn parse_content_range_total(raw: &str) -> Option<u64> {
    let (_, total_part) = raw.split_once('/')?;
    let trimmed = total_part.trim();
    if trimmed == "*" {
        return None;
    }
    trimmed.parse::<u64>().ok()
}

fn extract_etag(resp: &Response) -> Option<String> {
    resp.headers()
        .get(ETAG)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().to_owned())
}

fn extract_content_disposition_filename(resp: &Response) -> Option<String> {
    let raw = resp
        .headers()
        .get(CONTENT_DISPOSITION)
        .and_then(|v| v.to_str().ok())?;
    for part in raw.split(';') {
        let trimmed = part.trim();
        if let Some(rest) = trimmed
            .strip_prefix("filename*=")
            .or_else(|| trimmed.strip_prefix("FILENAME*="))
            && let Some((_, encoded)) = rest.rsplit_once("''")
        {
            let cleaned = encoded.trim_matches('"').replace("%20", " ");
            if !cleaned.is_empty() {
                return Some(cleaned);
            }
        }
        if let Some(rest) = trimmed
            .strip_prefix("filename=")
            .or_else(|| trimmed.strip_prefix("FILENAME="))
        {
            let cleaned = rest.trim_matches('"').trim();
            if !cleaned.is_empty() {
                return Some(cleaned.to_owned());
            }
        }
    }
    None
}

fn resolve_filename(request: &DownloadRequest, probe: &ProbeInfo) -> String {
    if let Some(explicit) = request.filename.as_deref().filter(|s| !s.trim().is_empty()) {
        return explicit.to_owned();
    }
    if let Some(suggested) = probe
        .suggested_filename
        .as_deref()
        .filter(|s| !s.trim().is_empty())
    {
        return suggested.to_owned();
    }
    if let Ok(parsed) = Url::parse(&probe.final_url)
        && let Some(seg) = parsed
            .path_segments()
            .and_then(Iterator::last)
            .filter(|s| !s.is_empty())
    {
        return seg.to_owned();
    }
    "download.bin".to_owned()
}

fn emit_progress(
    tx: Option<&watch::Sender<DownloadProgress>>,
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
    speed_bytes_per_sec: u64,
    active_chunks: usize,
) {
    if let Some(sender) = tx {
        let _ = sender.send(DownloadProgress {
            downloaded_bytes,
            total_bytes,
            speed_bytes_per_sec,
            active_chunks,
        });
    }
}

const fn is_retryable_status(status: StatusCode) -> bool {
    matches!(
        status,
        StatusCode::REQUEST_TIMEOUT
            | StatusCode::TOO_MANY_REQUESTS
            | StatusCode::INTERNAL_SERVER_ERROR
            | StatusCode::BAD_GATEWAY
            | StatusCode::SERVICE_UNAVAILABLE
            | StatusCode::GATEWAY_TIMEOUT
    )
}

fn is_retryable_reqwest(err: &reqwest::Error) -> bool {
    err.is_timeout() || err.is_connect() || err.is_body() || err.is_request()
}

fn is_retryable_error(err: &DownloadError) -> bool {
    match err {
        DownloadError::Http(e) => is_retryable_reqwest(e),
        DownloadError::HttpStatus { status, .. } => {
            StatusCode::from_u16(*status).is_ok_and(is_retryable_status)
        }
        _ => false,
    }
}
