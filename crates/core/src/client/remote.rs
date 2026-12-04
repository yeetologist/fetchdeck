use std::path::Path;
use std::time::Duration;

use futures_util::StreamExt;
use reqwest::header::{AUTHORIZATION, CONTENT_TYPE, HeaderMap, HeaderValue};
use serde::Deserialize;
use tokio::sync::{RwLock, broadcast, watch};
use tokio::task::JoinHandle;
use url::Url;

use super::{
    CaptchaRequest, CoreError, CoreEvent, CrawlerStatus, EVENT_CAPACITY, PackageSnapshot,
    PropertiesUpdate,
};
use crate::linkgrabber::service::IngestReport;
use crate::storage::{AccountView, AppConfig, StagedLinkRecord};
use crate::updater::UpdateReport;

const INITIAL_BACKOFF: Duration = Duration::from_secs(1);
const MAX_BACKOFF: Duration = Duration::from_secs(30);
const SSE_IDLE_TIMEOUT: Duration = Duration::from_secs(45);
const FILENAME_HEADER: &str = "X-Filename";

#[derive(Deserialize)]
struct ErrorBody {
    error: String,
}

pub(super) struct RemoteCore {
    http: reqwest::Client,
    base: Url,
    config: RwLock<AppConfig>,
    events: broadcast::Sender<CoreEvent>,
    clipboard: watch::Sender<bool>,
    pump: JoinHandle<()>,
}

impl Drop for RemoteCore {
    fn drop(&mut self) {
        self.pump.abort();
    }
}

impl RemoteCore {
    pub(super) async fn connect(base: Url, token: String) -> Result<Self, CoreError> {
        let mut auth = HeaderValue::from_str(&format!("Bearer {token}"))
            .map_err(|_| CoreError::Remote("invalid characters in API token".to_owned()))?;
        auth.set_sensitive(true);
        let mut headers = HeaderMap::new();
        headers.insert(AUTHORIZATION, auth);
        let http = reqwest::Client::builder()
            .default_headers(headers)
            .build()
            .map_err(|err| CoreError::Remote(err.to_string()))?;

        let config_url = build_endpoint(&base, &["config"])?;
        let resp = http
            .get(config_url)
            .send()
            .await
            .map_err(|err| CoreError::Remote(err.to_string()))?;
        let config: AppConfig = decode_json(check_response(resp).await?).await?;

        let (events, _) = broadcast::channel(EVENT_CAPACITY);
        let (clipboard, _) = watch::channel(config.clipboard_monitor_enabled);
        let events_url = build_endpoint(&base, &["events"])?;
        let pump = spawn_sse_pump(http.clone(), events_url, events.clone());

        Ok(Self {
            http,
            base,
            config: RwLock::new(config),
            events,
            clipboard,
            pump,
        })
    }

    pub(super) fn subscribe(&self) -> broadcast::Receiver<CoreEvent> {
        self.events.subscribe()
    }

    pub(super) fn clipboard_rx(&self) -> watch::Receiver<bool> {
        self.clipboard.subscribe()
    }

    pub(super) fn shutdown(&self) {
        self.pump.abort();
    }

    fn endpoint(&self, segments: &[&str]) -> Result<Url, CoreError> {
        build_endpoint(&self.base, segments)
    }

    pub(super) async fn downloads(&self) -> Result<Vec<PackageSnapshot>, CoreError> {
        let resp = self.send_get(&["downloads"]).await?;
        decode_json(resp).await
    }

    pub(super) async fn link_grabber(&self) -> Result<Vec<StagedLinkRecord>, CoreError> {
        let resp = self.send_get(&["linkgrabber"]).await?;
        decode_json(resp).await
    }

    pub(super) async fn crawler_status(&self) -> Result<CrawlerStatus, CoreError> {
        let resp = self.send_get(&["crawler"]).await?;
        decode_json(resp).await
    }

    pub(super) async fn cancel_crawl(&self) -> Result<(), CoreError> {
        self.send_empty_post(&["crawler", "cancel"]).await
    }

    pub(super) async fn add_links_with_options(
        &self,
        text: &str,
        deep: bool,
    ) -> Result<IngestReport, CoreError> {
        let body = serde_json::to_vec(&serde_json::json!({ "text": text, "deep": deep }))
            .map_err(|err| CoreError::Remote(err.to_string()))?;
        let resp = self.send_json_post(&["links"], body).await?;
        decode_json(resp).await
    }

    pub(super) async fn add_container(&self, path: &Path) -> Result<IngestReport, CoreError> {
        let filename = path
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| CoreError::Remote("container path has no UTF-8 file name".to_owned()))?;
        let bytes = tokio::fs::read(path)
            .await
            .map_err(|err| CoreError::Remote(err.to_string()))?;
        let resp = self
            .http
            .post(self.endpoint(&["containers"])?)
            .header(FILENAME_HEADER, filename)
            .body(bytes)
            .send()
            .await
            .map_err(|err| CoreError::Remote(err.to_string()))?;
        decode_json(check_response(resp).await?).await
    }

    pub(super) async fn confirm(&self, package_names: &[String]) -> Result<Vec<String>, CoreError> {
        let body = serde_json::to_vec(&serde_json::json!({ "packages": package_names }))
            .map_err(|err| CoreError::Remote(err.to_string()))?;
        let resp = self
            .send_json_post(&["linkgrabber", "confirm"], body)
            .await?;
        decode_json(resp).await
    }

    pub(super) async fn confirm_links(
        &self,
        link_ids: &[String],
    ) -> Result<Vec<String>, CoreError> {
        let body = serde_json::to_vec(&serde_json::json!({ "links": link_ids }))
            .map_err(|err| CoreError::Remote(err.to_string()))?;
        let resp = self
            .send_json_post(&["linkgrabber", "confirm"], body)
            .await?;
        decode_json(resp).await
    }

    pub(super) async fn update_staged_properties(
        &self,
        package_name: &str,
        link_id: Option<&str>,
        update: PropertiesUpdate,
    ) -> Result<(), CoreError> {
        let body = serde_json::to_vec(&serde_json::json!({
            "package_name": package_name,
            "link_id": link_id,
            "update": update,
        }))
        .map_err(|err| CoreError::Remote(err.to_string()))?;
        let _ = self
            .send_json_post(&["linkgrabber", "properties"], body)
            .await?;
        Ok(())
    }

    pub(super) async fn update_download_properties(
        &self,
        package_id: &str,
        item_id: Option<&str>,
        update: PropertiesUpdate,
    ) -> Result<(), CoreError> {
        let body = serde_json::to_vec(&serde_json::json!({
            "item_id": item_id,
            "update": update,
        }))
        .map_err(|err| CoreError::Remote(err.to_string()))?;
        let _ = self
            .send_json_post(&["packages", package_id, "properties"], body)
            .await?;
        Ok(())
    }

    pub(super) async fn start_all(&self) -> Result<(), CoreError> {
        self.send_empty_post(&["downloads", "start"]).await
    }

    pub(super) async fn pause_all(&self) {
        if let Err(err) = self.send_empty_post(&["downloads", "pause"]).await {
            tracing::warn!(%err, "remote pause_all failed");
        }
    }

    pub(super) async fn start(&self, package_id: &str) -> Result<(), CoreError> {
        self.send_empty_post(&["packages", package_id, "start"])
            .await
    }

    pub(super) async fn pause(&self, package_id: &str) -> Result<(), CoreError> {
        self.send_empty_post(&["packages", package_id, "pause"])
            .await
    }

    pub(super) async fn remove(
        &self,
        package_id: &str,
        delete_files: bool,
    ) -> Result<(), CoreError> {
        let resp = self
            .http
            .delete(with_files(
                self.endpoint(&["packages", package_id])?,
                delete_files,
            ))
            .send()
            .await
            .map_err(|err| CoreError::Remote(err.to_string()))?;
        check_response(resp).await?;
        Ok(())
    }

    pub(super) async fn reorder_packages(&self, package_ids: &[String]) -> Result<(), CoreError> {
        self.post_packages(&["downloads", "reorder"], package_ids)
            .await
    }

    pub(super) async fn reorder_staged_packages(&self, names: &[String]) -> Result<(), CoreError> {
        self.post_packages(&["linkgrabber", "reorder"], names).await
    }

    pub(super) async fn reorder_items(
        &self,
        ids: &[String],
        staged: bool,
    ) -> Result<(), CoreError> {
        let tab = if staged { "linkgrabber" } else { "downloads" };
        self.post_ids(&[tab, "reorder-items"], ids).await
    }

    async fn post_packages(&self, segments: &[&str], packages: &[String]) -> Result<(), CoreError> {
        let body = serde_json::to_vec(&serde_json::json!({ "packages": packages }))
            .map_err(|err| CoreError::Remote(err.to_string()))?;
        let _ = self.send_json_post(segments, body).await?;
        Ok(())
    }

    pub(super) async fn remove_items(
        &self,
        ids: &[String],
        delete_files: bool,
    ) -> Result<(), CoreError> {
        let body = serde_json::to_vec(&serde_json::json!({ "ids": ids }))
            .map_err(|err| CoreError::Remote(err.to_string()))?;
        let resp = self
            .http
            .post(with_files(
                self.endpoint(&["downloads", "remove"])?,
                delete_files,
            ))
            .header(CONTENT_TYPE, "application/json")
            .body(body)
            .send()
            .await
            .map_err(|err| CoreError::Remote(err.to_string()))?;
        check_response(resp).await?;
        Ok(())
    }

    pub(super) async fn remove_finished(&self) -> Result<(), CoreError> {
        self.send_empty_post(&["downloads", "remove-finished"])
            .await
    }

    pub(super) async fn remove_staged(&self, ids: &[String]) -> Result<(), CoreError> {
        self.post_ids(&["linkgrabber", "remove"], ids).await
    }

    async fn post_ids(&self, segments: &[&str], ids: &[String]) -> Result<(), CoreError> {
        let body = serde_json::to_vec(&serde_json::json!({ "ids": ids }))
            .map_err(|err| CoreError::Remote(err.to_string()))?;
        self.send_json_post(segments, body).await?;
        Ok(())
    }

    pub(super) async fn config(&self) -> AppConfig {
        match self.fetch_config().await {
            Ok(config) => {
                *self.config.write().await = config.clone();
                config
            }
            Err(err) => {
                tracing::warn!(%err, "remote config fetch failed; returning cached config");
                self.config.read().await.clone()
            }
        }
    }

    pub(super) async fn update_config(&self, config: AppConfig) -> Result<(), CoreError> {
        let body = serde_json::to_vec(&config).map_err(|err| CoreError::Remote(err.to_string()))?;
        let resp = self
            .http
            .put(self.endpoint(&["config"])?)
            .header(CONTENT_TYPE, "application/json")
            .body(body)
            .send()
            .await
            .map_err(|err| CoreError::Remote(err.to_string()))?;
        check_response(resp).await?;
        self.clipboard
            .send_replace(config.clipboard_monitor_enabled);
        *self.config.write().await = config;
        Ok(())
    }

    pub(super) async fn accounts(&self) -> Result<Vec<AccountView>, CoreError> {
        let resp = self.send_get(&["accounts"]).await?;
        decode_json(resp).await
    }

    pub(super) async fn account_hosters(&self) -> Result<Vec<String>, CoreError> {
        let resp = self.send_get(&["accounts", "hosters"]).await?;
        decode_json(resp).await
    }

    pub(super) async fn add_account(
        &self,
        hoster: &str,
        username: &str,
        password: &str,
    ) -> Result<AccountView, CoreError> {
        let body = serde_json::to_vec(&serde_json::json!({
            "hoster": hoster,
            "username": username,
            "password": password,
        }))
        .map_err(|_| CoreError::Remote("failed to encode account request".to_owned()))?;
        let resp = self.send_json_post(&["accounts"], body).await?;
        decode_json(resp).await
    }

    pub(super) async fn remove_account(&self, id: &str) -> Result<(), CoreError> {
        let resp = self
            .http
            .delete(self.endpoint(&["accounts", id])?)
            .send()
            .await
            .map_err(|err| CoreError::Remote(err.to_string()))?;
        check_response(resp).await?;
        Ok(())
    }

    pub(super) async fn set_account_enabled(
        &self,
        id: &str,
        enabled: bool,
    ) -> Result<(), CoreError> {
        let body = serde_json::to_vec(&serde_json::json!({ "enabled": enabled }))
            .map_err(|err| CoreError::Remote(err.to_string()))?;
        let _ = self
            .send_json_post(&["accounts", id, "enabled"], body)
            .await?;
        Ok(())
    }

    pub(super) async fn recheck_account(&self, id: &str) -> Result<AccountView, CoreError> {
        let resp = self
            .http
            .post(self.endpoint(&["accounts", id, "recheck"])?)
            .send()
            .await
            .map_err(|err| CoreError::Remote(err.to_string()))?;
        decode_json(check_response(resp).await?).await
    }

    pub(super) async fn captchas(&self) -> Result<Vec<CaptchaRequest>, CoreError> {
        let resp = self.send_get(&["captchas"]).await?;
        decode_json(resp).await
    }

    pub(super) async fn solve_captcha(
        &self,
        id: &str,
        answer: Option<String>,
    ) -> Result<(), CoreError> {
        let body = serde_json::to_vec(&serde_json::json!({ "answer": answer }))
            .map_err(|err| CoreError::Remote(err.to_string()))?;
        let _ = self.send_json_post(&["captchas", id], body).await?;
        Ok(())
    }

    pub(super) async fn update_plugins(&self) -> Result<UpdateReport, CoreError> {
        let resp = self
            .http
            .post(self.endpoint(&["plugins", "update"])?)
            .send()
            .await
            .map_err(|err| CoreError::Remote(err.to_string()))?;
        decode_json(check_response(resp).await?).await
    }

    async fn fetch_config(&self) -> Result<AppConfig, CoreError> {
        let resp = self.send_get(&["config"]).await?;
        decode_json(resp).await
    }

    async fn send_get(&self, segments: &[&str]) -> Result<reqwest::Response, CoreError> {
        let resp = self
            .http
            .get(self.endpoint(segments)?)
            .send()
            .await
            .map_err(|err| CoreError::Remote(err.to_string()))?;
        check_response(resp).await
    }

    async fn send_empty_post(&self, segments: &[&str]) -> Result<(), CoreError> {
        let resp = self
            .http
            .post(self.endpoint(segments)?)
            .send()
            .await
            .map_err(|err| CoreError::Remote(err.to_string()))?;
        check_response(resp).await?;
        Ok(())
    }

    async fn send_json_post(
        &self,
        segments: &[&str],
        body: Vec<u8>,
    ) -> Result<reqwest::Response, CoreError> {
        let resp = self
            .http
            .post(self.endpoint(segments)?)
            .header(CONTENT_TYPE, "application/json")
            .body(body)
            .send()
            .await
            .map_err(|err| CoreError::Remote(err.to_string()))?;
        check_response(resp).await
    }
}

fn with_files(mut url: Url, delete_files: bool) -> Url {
    if delete_files {
        url.query_pairs_mut().append_pair("files", "true");
    }
    url
}

fn build_endpoint(base: &Url, segments: &[&str]) -> Result<Url, CoreError> {
    let mut url = base.clone();
    {
        let mut path = url
            .path_segments_mut()
            .map_err(|()| CoreError::Remote("base URL cannot be a base".to_owned()))?;
        path.pop_if_empty();
        path.push("v1");
        for segment in segments {
            path.push(segment);
        }
    }
    Ok(url)
}

async fn check_response(resp: reqwest::Response) -> Result<reqwest::Response, CoreError> {
    let status = resp.status();
    if status.is_success() {
        return Ok(resp);
    }
    let body = resp.bytes().await.unwrap_or_default();
    let message = serde_json::from_slice::<ErrorBody>(&body)
        .ok()
        .map(|err| err.error)
        .filter(|msg| !msg.is_empty())
        .unwrap_or_else(|| format!("HTTP {status}"));
    Err(CoreError::Remote(message))
}

async fn decode_json<T: for<'de> Deserialize<'de>>(
    resp: reqwest::Response,
) -> Result<T, CoreError> {
    let bytes = resp
        .bytes()
        .await
        .map_err(|err| CoreError::Remote(err.to_string()))?;
    serde_json::from_slice(&bytes).map_err(|err| CoreError::Remote(err.to_string()))
}

fn spawn_sse_pump(
    http: reqwest::Client,
    events_url: Url,
    tx: broadcast::Sender<CoreEvent>,
) -> JoinHandle<()> {
    tokio::spawn(async move {
        let mut backoff = INITIAL_BACKOFF;
        loop {
            match http.get(events_url.clone()).send().await {
                Ok(resp) if resp.status().is_success() => {
                    backoff = INITIAL_BACKOFF;
                    let _ = tx.send(CoreEvent::Resync);
                    let mut parser = SseParser::default();
                    let mut stream = resp.bytes_stream();
                    loop {
                        let Ok(Some(item)) =
                            tokio::time::timeout(SSE_IDLE_TIMEOUT, stream.next()).await
                        else {
                            tracing::warn!("SSE stream ended or went silent; reconnecting");
                            break;
                        };
                        match item {
                            Ok(chunk) => {
                                for frame in parser.push(&chunk) {
                                    if let Some(ev) = parse_sse_frame(&frame) {
                                        let _ = tx.send(ev);
                                    }
                                }
                            }
                            Err(err) => {
                                tracing::warn!(%err, "SSE stream error; reconnecting");
                                break;
                            }
                        }
                    }
                }
                Ok(resp) => {
                    tracing::warn!(status = %resp.status(), "SSE connect rejected; retrying");
                }
                Err(err) => {
                    tracing::warn!(%err, "SSE connect failed; retrying");
                }
            }
            tokio::time::sleep(backoff).await;
            backoff = (backoff * 2).min(MAX_BACKOFF);
        }
    })
}

#[derive(Debug, PartialEq, Eq)]
struct SseFrame {
    event: Option<String>,
    data: String,
}

#[derive(Default)]
struct SseParser {
    buf: Vec<u8>,
    event: Option<String>,
    data: Vec<String>,
}

impl SseParser {
    fn push(&mut self, chunk: &[u8]) -> Vec<SseFrame> {
        self.buf.extend_from_slice(chunk);
        let mut frames = Vec::new();
        while let Some(pos) = self.buf.iter().position(|&b| b == b'\n') {
            let mut line_bytes: Vec<u8> = self.buf.drain(..=pos).collect();
            line_bytes.pop();
            if line_bytes.last() == Some(&b'\r') {
                line_bytes.pop();
            }
            let line = String::from_utf8_lossy(&line_bytes);
            if let Some(frame) = self.feed_line(&line) {
                frames.push(frame);
            }
        }
        frames
    }

    fn feed_line(&mut self, line: &str) -> Option<SseFrame> {
        if line.is_empty() {
            if self.event.is_none() && self.data.is_empty() {
                return None;
            }
            let event = self.event.take();
            let data = self.data.join("\n");
            self.data.clear();
            return Some(SseFrame { event, data });
        }
        if line.starts_with(':') {
            return None;
        }
        if let Some(rest) = line.strip_prefix("event:") {
            self.event = Some(rest.strip_prefix(' ').unwrap_or(rest).to_owned());
        } else if let Some(rest) = line.strip_prefix("data:") {
            self.data
                .push(rest.strip_prefix(' ').unwrap_or(rest).to_owned());
        }
        None
    }
}

fn parse_sse_frame(frame: &SseFrame) -> Option<CoreEvent> {
    if frame.event.as_deref() == Some("lagged") {
        return Some(CoreEvent::Resync);
    }
    if frame.data.is_empty() {
        return None;
    }
    match serde_json::from_str::<CoreEvent>(&frame.data) {
        Ok(event) => Some(event),
        Err(err) => {
            tracing::warn!(%err, "ignoring unrecognized SSE event");
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::DownloadStatus;

    #[test]
    fn sse_parser_handles_data_lagged_keepalive_and_split_chunks() {
        let mut parser = SseParser::default();

        assert_eq!(parser.push(b": keep-alive\n\n"), Vec::new());

        let json = serde_json::to_string(&CoreEvent::ItemState {
            item_id: "item-1".to_owned(),
            status: DownloadStatus::Completed,
            error: None,
        })
        .expect("serialize event");
        let raw = format!("data: {json}\r\n\r\n");
        let (first, second) = raw.split_at(raw.len() / 2);
        assert_eq!(parser.push(first.as_bytes()), Vec::new());
        let frames = parser.push(second.as_bytes());
        assert_eq!(frames.len(), 1);
        assert!(matches!(
            parse_sse_frame(&frames[0]),
            Some(CoreEvent::ItemState {
                ref item_id,
                status: DownloadStatus::Completed,
                error: None,
            }) if item_id == "item-1"
        ));

        let lagged = parser.push(b"event: lagged\ndata:\n\n");
        assert_eq!(lagged.len(), 1);
        assert!(matches!(
            parse_sse_frame(&lagged[0]),
            Some(CoreEvent::Resync)
        ));

        let batch = parser
            .push(b": ping\n\ndata: {\"type\":\"DownloadsChanged\"}\n\nevent: lagged\ndata: \n\n");
        assert_eq!(batch.len(), 2);
        assert!(matches!(
            parse_sse_frame(&batch[0]),
            Some(CoreEvent::DownloadsChanged)
        ));
        assert!(matches!(
            parse_sse_frame(&batch[1]),
            Some(CoreEvent::Resync)
        ));
    }
}
