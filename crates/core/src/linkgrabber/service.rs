use std::collections::HashSet;
use std::future::Future;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use thiserror::Error;
use tokio::sync::{Semaphore, mpsc, watch};
use tokio::task::JoinSet;
use url::Url;

use crate::container::dlc::{DlcKeyResolver, decode_dlc};
use crate::container::{
    ContainerDocument, ContainerError, ContainerKind, ccf, detect_kind_by_extension, rsdf,
};
use crate::engine::http::{DownloadError, HttpDownloadEngine};
use crate::linkgrabber::extract::extract_urls;
use crate::linkgrabber::filter::{FilterContext, FilterDecision, LinkFilterEngine};
use crate::linkgrabber::naming::ParsedFilename;
use crate::linkgrabber::rules::{PackageRuleEngine, group_into_packages};
use crate::linkgrabber::{Availability, GrabbedLink, GrabbedPackage};

const DEFAULT_MAX_CONCURRENT_CHECKS: usize = 8;
const FALLBACK_FILENAME: &str = "download.bin";

#[derive(Debug, Error)]
pub enum LinkGrabberError {
    #[error("container decode error: {0}")]
    Container(#[from] ContainerError),
    #[error("filesystem error: {0}")]
    Io(#[from] std::io::Error),
    #[error("unsupported container file: {0}")]
    UnsupportedContainer(String),
    #[error("DLC decoding requires a configured DlcKeyResolver (ADR-007)")]
    MissingDlcResolver,
}

/// Summary returned after ingesting raw text or a container file into `LinkGrabber`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IngestReport {
    pub packages: Vec<GrabbedPackage>,
    pub filtered_out: usize,
    pub duplicates_skipped: usize,
}

/// Orchestrates link extraction, container decoding, deduplication, concurrent online
/// availability checks, filtering, and Packagizer grouping.
pub struct LinkGrabberService {
    engine: HttpDownloadEngine,
    filter: LinkFilterEngine,
    rules: PackageRuleEngine,
    default_download_dir: String,
    max_concurrent_checks: usize,
    dlc_resolver: Option<Arc<dyn DlcKeyResolver + Send + Sync>>,
    seen_urls: HashSet<String>,
}

impl LinkGrabberService {
    #[must_use]
    pub fn new(engine: HttpDownloadEngine, default_download_dir: impl Into<String>) -> Self {
        Self {
            engine,
            filter: LinkFilterEngine::default(),
            rules: PackageRuleEngine::default(),
            default_download_dir: default_download_dir.into(),
            max_concurrent_checks: DEFAULT_MAX_CONCURRENT_CHECKS,
            dlc_resolver: None,
            seen_urls: HashSet::new(),
        }
    }

    #[must_use]
    pub fn with_filter(mut self, filter: LinkFilterEngine) -> Self {
        self.filter = filter;
        self
    }

    #[must_use]
    pub fn with_rules(mut self, rules: PackageRuleEngine) -> Self {
        self.rules = rules;
        self
    }

    #[must_use]
    pub fn with_dlc_resolver(mut self, resolver: Arc<dyn DlcKeyResolver + Send + Sync>) -> Self {
        self.dlc_resolver = Some(resolver);
        self
    }

    #[must_use]
    pub fn with_max_concurrent_checks(mut self, max: usize) -> Self {
        self.max_concurrent_checks = max.max(1);
        self
    }

    /// Seeds deduplication state with URLs already in the active download queue or staged table.
    pub fn seed_known_urls<I, S>(&mut self, urls: I)
    where
        I: IntoIterator<Item = S>,
        S: Into<String>,
    {
        for url in urls {
            self.seen_urls.insert(url.into());
        }
    }

    /// Extracts URLs from raw text (e.g. clipboard or paste dialog) and runs the full
    /// deduplication, optional online check, filter, and Packagizer pipeline.
    pub async fn ingest_text(&mut self, text: &str, check_online: bool) -> IngestReport {
        let links: Vec<GrabbedLink> = extract_urls(text)
            .into_iter()
            .map(|item| {
                let filename = item
                    .suggested_filename
                    .unwrap_or_else(|| FALLBACK_FILENAME.to_owned());
                GrabbedLink::new(item.url, item.host, filename)
            })
            .collect();
        self.ingest_links(links, check_online).await
    }

    /// Decodes a `.ccf`, `.rsdf`, or `.dlc` container file and runs its links through the
    /// `LinkGrabber` pipeline while preserving container package names and metadata.
    pub async fn ingest_container_file(
        &mut self,
        path: &Path,
        check_online: bool,
    ) -> Result<IngestReport, LinkGrabberError> {
        let Some(kind) = detect_kind_by_extension(path) else {
            return Err(LinkGrabberError::UnsupportedContainer(
                path.display().to_string(),
            ));
        };

        let doc = match kind {
            ContainerKind::Ccf => {
                let bytes = tokio::fs::read(path).await?;
                ccf::decode_ccf(&bytes)?
            }
            ContainerKind::Rsdf => {
                let text = tokio::fs::read_to_string(path).await?;
                rsdf::decode_rsdf(&text)?
            }
            ContainerKind::Dlc => {
                let Some(resolver) = self.dlc_resolver.as_ref() else {
                    return Err(LinkGrabberError::MissingDlcResolver);
                };
                let text = tokio::fs::read_to_string(path).await?;
                decode_dlc(&text, &DynDlcResolver(resolver.as_ref()))?
            }
        };

        let links = links_from_container(&doc);
        Ok(self.ingest_links(links, check_online).await)
    }

    async fn ingest_links(&mut self, links: Vec<GrabbedLink>, check_online: bool) -> IngestReport {
        let mut unique = Vec::with_capacity(links.len());
        let mut batch_seen = HashSet::new();
        let mut duplicates_skipped = 0usize;

        for link in links {
            if self.seen_urls.contains(&link.url) || !batch_seen.insert(link.url.clone()) {
                duplicates_skipped += 1;
                continue;
            }
            unique.push(link);
        }

        if check_online && !unique.is_empty() {
            unique = check_links_online(&self.engine, unique, self.max_concurrent_checks).await;
        }

        let mut accepted = Vec::with_capacity(unique.len());
        let mut filtered_out = 0usize;
        for link in unique {
            let ctx = FilterContext {
                url: &link.url,
                host: &link.host,
                filename: &link.filename,
                file_size: link.file_size,
                file_type: link.file_type,
            };
            match self.filter.evaluate(&ctx) {
                FilterDecision::Accept => {
                    self.seen_urls.insert(link.url.clone());
                    accepted.push(link);
                }
                FilterDecision::Drop { .. } => filtered_out += 1,
            }
        }

        let packages = group_into_packages(accepted, &self.default_download_dir, &self.rules);
        IngestReport {
            packages,
            filtered_out,
            duplicates_skipped,
        }
    }
}

struct DynDlcResolver<'a>(&'a dyn DlcKeyResolver);

impl DlcKeyResolver for DynDlcResolver<'_> {
    fn resolve_key(&self, key_block_88: &str) -> Result<[u8; 16], ContainerError> {
        self.0.resolve_key(key_block_88)
    }
}

fn links_from_container(doc: &ContainerDocument) -> Vec<GrabbedLink> {
    let mut out = Vec::new();
    for pkg in &doc.packages {
        for item in &pkg.links {
            let parsed_url = Url::parse(&item.url).ok();
            let host = parsed_url
                .as_ref()
                .and_then(|u| u.host_str().map(str::to_ascii_lowercase))
                .unwrap_or_default();
            let filename = item
                .filename
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .map(ToOwned::to_owned)
                .or_else(|| {
                    parsed_url
                        .as_ref()
                        .and_then(|u| u.path_segments()?.next_back())
                        .filter(|s| !s.is_empty())
                        .map(ToOwned::to_owned)
                })
                .unwrap_or_else(|| FALLBACK_FILENAME.to_owned());

            let mut link = GrabbedLink::new(item.url.clone(), host, filename);
            link.file_size = item.size;
            if let Some(pkg_name) = pkg.name.as_deref().filter(|s| !s.trim().is_empty()) {
                link.desired_package = Some(pkg_name.to_owned());
            }
            out.push(link);
        }
    }
    out
}

async fn check_links_online(
    engine: &HttpDownloadEngine,
    links: Vec<GrabbedLink>,
    max_concurrent: usize,
) -> Vec<GrabbedLink> {
    let sem = Arc::new(Semaphore::new(max_concurrent.max(1)));
    let mut join_set = JoinSet::new();
    let count = links.len();

    for (idx, mut link) in links.into_iter().enumerate() {
        let engine = engine.clone();
        let sem = Arc::clone(&sem);
        join_set.spawn(async move {
            let Ok(_permit) = sem.acquire_owned().await else {
                return (idx, link);
            };
            match engine.probe(&link.url, &[]).await {
                Ok(probe) => {
                    link.availability = Availability::Online;
                    link.file_size = probe.content_length.or(link.file_size);
                    if let Some(name) = probe.suggested_filename.filter(|s| !s.trim().is_empty()) {
                        link.file_type = ParsedFilename::parse(&name).file_type();
                        link.filename = name;
                    }
                }
                Err(DownloadError::HttpStatus { status, .. }) if matches!(status, 404 | 410) => {
                    link.availability = Availability::Offline {
                        status: Some(status),
                    };
                }
                Err(_) => {
                    link.availability = Availability::Unknown;
                }
            }
            (idx, link)
        });
    }

    let mut ordered: Vec<Option<GrabbedLink>> = vec![None; count];
    while let Some(res) = join_set.join_next().await {
        if let Ok((idx, link)) = res
            && let Some(slot) = ordered.get_mut(idx)
        {
            *slot = Some(link);
        }
    }
    ordered.into_iter().flatten().collect()
}

/// Spawns a background OS clipboard monitor backed by `arboard` (ADR-015).
///
/// Each poll runs inside `spawn_blocking` so platform clipboard handles never cross thread
/// boundaries. Emits newly observed non-empty clipboard text on `tx` whenever `enabled` is `true`.
#[must_use]
pub fn spawn_clipboard_watcher(
    poll_interval: Duration,
    enabled: watch::Receiver<bool>,
    tx: mpsc::Sender<String>,
) -> tokio::task::JoinHandle<()> {
    spawn_clipboard_watcher_with(poll_interval, enabled, tx, || async {
        tokio::task::spawn_blocking(|| {
            arboard::Clipboard::new()
                .ok()
                .and_then(|mut cb| cb.get_text().ok())
        })
        .await
        .ok()
        .flatten()
    })
}

/// Spawns a clipboard monitor with an injected async reader (for deterministic tests).
#[must_use]
pub fn spawn_clipboard_watcher_with<F, Fut>(
    poll_interval: Duration,
    mut enabled: watch::Receiver<bool>,
    tx: mpsc::Sender<String>,
    mut read_clipboard: F,
) -> tokio::task::JoinHandle<()>
where
    F: FnMut() -> Fut + Send + 'static,
    Fut: Future<Output = Option<String>> + Send,
{
    tokio::spawn(async move {
        let mut last_seen = String::new();
        loop {
            if !*enabled.borrow() {
                if enabled.changed().await.is_err() {
                    break;
                }
                continue;
            }

            if let Some(text) = read_clipboard().await {
                let trimmed = text.trim();
                if !trimmed.is_empty() && text != last_seen {
                    last_seen.clone_from(&text);
                    if tx.send(text).await.is_err() {
                        break;
                    }
                }
            }

            tokio::select! {
                biased;
                changed = enabled.changed() => {
                    if changed.is_err() {
                        break;
                    }
                }
                () = tx.closed() => break,
                () = tokio::time::sleep(poll_interval) => {}
            }
        }
    })
}
