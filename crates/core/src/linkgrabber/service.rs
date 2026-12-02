use std::collections::HashSet;
use std::future::Future;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use thiserror::Error;
use tokio::sync::{Semaphore, mpsc, watch};
use tokio::task::JoinSet;
use url::Url;

use crate::container::dlc::{
    DlcKeyResolver, decode_dlc, decrypt_dlc_payload, parse_dlc_xml, resolve_key_http,
    split_dlc_envelope,
};
use crate::container::{
    ContainerDocument, ContainerError, ContainerKind, ccf, detect_kind_by_extension, rsdf,
};
use crate::engine::http::{DownloadError, HttpDownloadEngine};
use crate::linkgrabber::deep::{
    DeepFetchOutcome, fetch_and_extract_page, is_direct_downloadable_url,
};
use crate::linkgrabber::extract::{ExtractedLink, extract_urls};
use crate::linkgrabber::filter::{FilterContext, FilterDecision, LinkFilterEngine};
use crate::linkgrabber::naming::ParsedFilename;
use crate::linkgrabber::rules::{
    PACKAGE_NAME_VAR, PackageRuleEngine, SpecialPackageOptions, contains_package_name_var,
    group_into_packages_with_options,
};
use crate::linkgrabber::{
    Availability, CoveredDomains, GrabbedLink, GrabbedPackage, domain_covers,
};
use fetchdeck_plugin_rt::{
    OnlineCheckResult, OnlineState, PluginError, PluginKind, QuickJsHost, ytdlp,
};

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

/// Current phase of an in-progress `LinkGrabber` crawl.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CrawlPhase {
    Decoding,
    Expanding,
    Checking,
}

/// Snapshot of `LinkGrabber` crawl activity across active and queued jobs.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct CrawlerStatus {
    pub active: bool,
    pub phase: Option<CrawlPhase>,
    pub done: usize,
    pub total: usize,
    pub queued: usize,
}

impl CrawlerStatus {
    /// Returns `true` when a crawl is running or additional crawl jobs are queued.
    #[must_use]
    pub const fn is_busy(&self) -> bool {
        self.active || self.queued > 0
    }
}

/// Progress update emitted during a single crawl job.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CrawlProgress {
    pub phase: CrawlPhase,
    pub done: usize,
    pub total: usize,
}

/// Progress reporter and generation-based cancel handle for a single crawl job.
pub struct CrawlControl<'a> {
    on_progress: &'a (dyn Fn(CrawlProgress) + Send + Sync),
    cancel_rx: watch::Receiver<u64>,
    start_gen: u64,
}

impl<'a> CrawlControl<'a> {
    #[must_use]
    pub fn new(
        on_progress: &'a (dyn Fn(CrawlProgress) + Send + Sync),
        cancel_rx: watch::Receiver<u64>,
        start_gen: u64,
    ) -> Self {
        Self {
            on_progress,
            cancel_rx,
            start_gen,
        }
    }

    fn report(&self, phase: CrawlPhase, done: usize, total: usize) {
        (self.on_progress)(CrawlProgress { phase, done, total });
    }

    fn is_cancelled(&self) -> bool {
        *self.cancel_rx.borrow() > self.start_gen
    }

    async fn cancelled(&mut self) {
        let start = self.start_gen;
        let _ = self.cancel_rx.wait_for(|&g| g > start).await;
    }
}

/// Summary returned after ingesting raw text or a container file into `LinkGrabber`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct IngestReport {
    pub packages: Vec<GrabbedPackage>,
    pub filtered_out: usize,
    pub duplicates_skipped: usize,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub warnings: Vec<String>,
}

/// Orchestrates link extraction, container decoding, deduplication, concurrent online
/// availability checks, filtering, and Packagizer grouping.
pub struct LinkGrabberService {
    engine: HttpDownloadEngine,
    filter: LinkFilterEngine,
    rules: PackageRuleEngine,
    default_download_dir: String,
    subfolder_by_package: bool,
    deep_analyze_unknown_html: bool,
    special_packages: SpecialPackageOptions,
    max_concurrent_checks: usize,
    dlc_resolver: Option<Arc<dyn DlcKeyResolver + Send + Sync>>,
    dlc_key_service_url: Option<String>,
    plugins: Option<Arc<QuickJsHost>>,
    covered: CoveredDomains,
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
            subfolder_by_package: false,
            deep_analyze_unknown_html: true,
            special_packages: SpecialPackageOptions::default(),
            max_concurrent_checks: DEFAULT_MAX_CONCURRENT_CHECKS,
            dlc_resolver: None,
            dlc_key_service_url: None,
            plugins: None,
            covered: CoveredDomains::default(),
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

    /// Folder given to new packages (follows `AppConfig.default_download_dir`).
    pub fn set_default_download_dir(&mut self, dir: impl Into<String>) {
        self.default_download_dir = dir.into();
    }

    /// Folder template new packages get: the default dir, plus `<fd:packagename>` when enabled.
    #[must_use]
    pub fn effective_default_dir(&self) -> String {
        if self.subfolder_by_package && !contains_package_name_var(&self.default_download_dir) {
            Path::new(&self.default_download_dir)
                .join(PACKAGE_NAME_VAR)
                .display()
                .to_string()
        } else {
            self.default_download_dir.clone()
        }
    }

    /// When enabled, new packages inherit `<default_download_dir>/<fd:packagename>` as a template.
    pub const fn set_subfolder_by_package(&mut self, enabled: bool) {
        self.subfolder_by_package = enabled;
    }

    /// When enabled, unrecognized URLs serving HTML are automatically deep-analyzed.
    pub const fn set_deep_analyze_unknown_html(&mut self, enabled: bool) {
        self.deep_analyze_unknown_html = enabled;
    }

    /// Whether unrecognized HTML pages are automatically deep-analyzed.
    #[must_use]
    pub const fn deep_analyze_unknown_html(&self) -> bool {
        self.deep_analyze_unknown_html
    }

    /// Plain default download directory (without `<fd:packagename>`), used by special packages.
    #[must_use]
    pub fn plain_default_dir(&self) -> &str {
        &self.default_download_dir
    }

    /// Configures `"Various Files"` and `"Offline Files"` grouping.
    pub const fn set_special_packages(&mut self, options: SpecialPackageOptions) {
        self.special_packages = options;
    }

    /// Current `"Various Files"` and `"Offline Files"` grouping settings.
    #[must_use]
    pub const fn special_packages(&self) -> SpecialPackageOptions {
        self.special_packages
    }

    /// Configures or clears the remote HTTP/S DLC key service URL (ADR-007).
    pub fn set_dlc_key_service_url(&mut self, url: Option<String>) {
        self.dlc_key_service_url = url.and_then(|u| {
            let trimmed = u.trim();
            (!trimmed.is_empty()).then(|| trimmed.to_owned())
        });
    }

    /// Decrypter plugins expand matching URLs; hoster plugins answer online checks.
    #[must_use]
    pub fn with_plugins(mut self, plugins: Arc<QuickJsHost>) -> Self {
        self.plugins = Some(plugins);
        self
    }

    /// Plugin-less links on these domains skip the online probe (a multihost resolves them).
    #[must_use]
    pub fn with_covered_domains(mut self, covered: CoveredDomains) -> Self {
        self.covered = covered;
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

    /// Removes URLs from the deduplication set so removed downloads can be re-added.
    pub fn forget_urls<I, S>(&mut self, urls: I)
    where
        I: IntoIterator<Item = S>,
        S: AsRef<str>,
    {
        for url in urls {
            self.seen_urls.remove(url.as_ref());
        }
    }

    /// Extracts URLs from raw text (e.g. clipboard or paste dialog) and runs the full
    /// deduplication, optional online check, filter, and Packagizer pipeline.
    pub async fn ingest_text(&mut self, text: &str, check_online: bool) -> IngestReport {
        self.ingest_text_with_options(text, check_online, false)
            .await
    }

    /// Like [`Self::ingest_text`], with explicit control over deep HTML link analysis.
    ///
    /// When `deep_analyze` is `true`, each pasted URL is fetched and scanned for embedded links
    /// before decrypter plugins run on the discovered URLs. When `false`, deep analysis only runs
    /// on unrecognized HTML pages if `deep_analyze_unknown_html` is enabled.
    pub async fn ingest_text_with_options(
        &mut self,
        text: &str,
        check_online: bool,
        deep_analyze: bool,
    ) -> IngestReport {
        self.ingest_text_controlled(text, check_online, deep_analyze, None)
            .await
    }

    /// Like [`Self::ingest_text_with_options`], with optional live progress reporting and
    /// cancellation. Cancelling keeps already-discovered links (unchecked ones remain `Unknown`).
    pub async fn ingest_text_controlled(
        &mut self,
        text: &str,
        check_online: bool,
        deep_analyze: bool,
        mut control: Option<&mut CrawlControl<'_>>,
    ) -> IngestReport {
        let (links, warnings) = self
            .expand_input_urls(text, deep_analyze, &mut control)
            .await;
        self.ingest_links(links, check_online, warnings, &mut control)
            .await
    }

    /// Decodes a `.ccf`, `.rsdf`, or `.dlc` container file and runs its links through the
    /// `LinkGrabber` pipeline while preserving container package names and metadata.
    pub async fn ingest_container_file(
        &mut self,
        path: &Path,
        check_online: bool,
    ) -> Result<IngestReport, LinkGrabberError> {
        self.ingest_container_controlled(path, check_online, None)
            .await
    }

    /// Like [`Self::ingest_container_file`], with optional live progress reporting and
    /// cancellation.
    pub async fn ingest_container_controlled(
        &mut self,
        path: &Path,
        check_online: bool,
        mut control: Option<&mut CrawlControl<'_>>,
    ) -> Result<IngestReport, LinkGrabberError> {
        let Some(kind) = detect_kind_by_extension(path) else {
            return Err(LinkGrabberError::UnsupportedContainer(
                path.display().to_string(),
            ));
        };
        report_progress(&control, CrawlPhase::Decoding, 0, 0);
        if is_cancelled(&control) {
            return Ok(IngestReport::default());
        }

        let Some(doc) = self.decode_container(path, kind, &mut control).await? else {
            return Ok(IngestReport::default());
        };

        let links = links_from_container(&doc);
        Ok(self
            .ingest_links(links, check_online, Vec::new(), &mut control)
            .await)
    }

    async fn decode_container(
        &self,
        path: &Path,
        kind: ContainerKind,
        control: &mut Option<&mut CrawlControl<'_>>,
    ) -> Result<Option<ContainerDocument>, LinkGrabberError> {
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
                let text = tokio::fs::read_to_string(path).await?;
                if let Some(resolver) = self.dlc_resolver.as_ref() {
                    decode_dlc(&text, &DynDlcResolver(resolver.as_ref()))?
                } else if let Some(service_url) = self.dlc_key_service_url.as_deref() {
                    let (payload_b64, key_block) = split_dlc_envelope(&text)?;
                    let Some(key_res) = race_cancel(
                        control,
                        resolve_key_http(self.engine.client(), service_url, &key_block),
                    )
                    .await
                    else {
                        return Ok(None);
                    };
                    let xml = decrypt_dlc_payload(&payload_b64, &key_res?)?;
                    parse_dlc_xml(&xml)?
                } else {
                    return Err(LinkGrabberError::MissingDlcResolver);
                }
            }
        };
        Ok(Some(doc))
    }

    /// Extracts URLs from `text`, applying explicit deep analysis, auto-fallback deep analysis,
    /// and decrypter plugin expansion.
    async fn expand_input_urls(
        &self,
        text: &str,
        deep_analyze: bool,
        control: &mut Option<&mut CrawlControl<'_>>,
    ) -> (Vec<GrabbedLink>, Vec<String>) {
        let extracted = extract_urls(text);
        let total = extracted.len();
        report_progress(control, CrawlPhase::Expanding, 0, total);
        let mut out = Vec::with_capacity(total);
        let mut warnings = Vec::new();
        for (idx, item) in extracted.into_iter().enumerate() {
            if is_cancelled(control) {
                break;
            }
            if !self
                .expand_one_url(item, deep_analyze, &mut out, &mut warnings, control)
                .await
            {
                break;
            }
            report_progress(control, CrawlPhase::Expanding, idx + 1, total);
        }
        (out, warnings)
    }

    async fn expand_one_url(
        &self,
        item: ExtractedLink,
        deep_analyze: bool,
        out: &mut Vec<GrabbedLink>,
        warnings: &mut Vec<String>,
        control: &mut Option<&mut CrawlControl<'_>>,
    ) -> bool {
        if deep_analyze {
            let Some(outcome) = self.deep_analyze_url(&item.url, control).await else {
                return false;
            };
            match outcome {
                DeepExpandOutcome::Links(links) => {
                    out.extend(links);
                    return true;
                }
                DeepExpandOutcome::Fallback(warning) => {
                    if let Some(w) = warning {
                        warnings.push(w);
                    }
                }
            }
            let Some(decrypted) =
                race_cancel(control, self.expand_decrypter_url(&item.url, None)).await
            else {
                return false;
            };
            if let Some(links) = decrypted {
                out.extend(links);
            } else {
                out.push(grabbed_from_extracted(item));
            }
            return true;
        }

        let Some(decrypted) =
            race_cancel(control, self.expand_decrypter_url(&item.url, None)).await
        else {
            return false;
        };
        if let Some(links) = decrypted {
            out.extend(links);
            return true;
        }

        if self.deep_analyze_unknown_html
            && !is_direct_downloadable_url(&item.url)
            && !self.has_hoster_or_multihost(&item.url, &item.host).await
        {
            let Some(outcome) = self.deep_analyze_url(&item.url, control).await else {
                return false;
            };
            match outcome {
                DeepExpandOutcome::Links(links) => {
                    out.extend(links);
                    return true;
                }
                DeepExpandOutcome::Fallback(warning) => {
                    if let Some(w) = warning {
                        warnings.push(w);
                    }
                }
            }
        }

        out.push(grabbed_from_extracted(item));
        true
    }

    async fn deep_analyze_url(
        &self,
        url: &str,
        control: &mut Option<&mut CrawlControl<'_>>,
    ) -> Option<DeepExpandOutcome> {
        let fetched =
            race_cancel(control, fetch_and_extract_page(self.engine.client(), url)).await?;
        let result = match fetched {
            DeepFetchOutcome::Analyzed(res) => res,
            DeepFetchOutcome::NotAnalyzable => return Some(DeepExpandOutcome::Fallback(None)),
            DeepFetchOutcome::Failed(reason) => {
                return Some(DeepExpandOutcome::Fallback(Some(reason)));
            }
        };

        let mut out = Vec::new();
        for discovered in result.urls {
            if is_cancelled(control) {
                break;
            }
            let Some(decrypted) =
                race_cancel(control, self.expand_decrypter_url(&discovered, None)).await
            else {
                break;
            };
            if let Some(links) = decrypted {
                out.extend(links);
                continue;
            }
            let host = Url::parse(&discovered)
                .ok()
                .and_then(|u| u.host_str().map(str::to_ascii_lowercase))
                .unwrap_or_default();
            if self.has_hoster_or_multihost(&discovered, &host).await
                || is_direct_downloadable_url(&discovered)
            {
                out.push(build_grabbed_link(discovered, None, None, None));
            }
        }
        if out.is_empty() {
            Some(DeepExpandOutcome::Fallback(None))
        } else {
            Some(DeepExpandOutcome::Links(out))
        }
    }

    async fn expand_decrypter_url(
        &self,
        url: &str,
        fallback_package: Option<&str>,
    ) -> Option<Vec<GrabbedLink>> {
        let plugins = self.plugins.as_ref()?;
        match plugins.decrypt_links(url).await {
            Ok(decrypted) => {
                let pkg = decrypted
                    .package_name
                    .as_deref()
                    .filter(|s| !s.trim().is_empty())
                    .or(fallback_package);
                let mut out = Vec::with_capacity(decrypted.links.len());
                for entry in decrypted.links {
                    let has_name = entry
                        .filename
                        .as_deref()
                        .is_some_and(|s| !s.trim().is_empty());
                    let mut link = build_grabbed_link(
                        entry.url,
                        entry.filename.as_deref(),
                        entry.size_bytes,
                        pkg,
                    );
                    if has_name {
                        link.availability = Availability::Online;
                    }
                    out.push(link);
                }
                Some(out)
            }
            Err(PluginError::NoPlugin(_)) => None,
            Err(err) => {
                tracing::warn!(%url, %err, "decrypter failed; keeping original link");
                None
            }
        }
    }

    async fn has_hoster_or_multihost(&self, url: &str, host: &str) -> bool {
        if let Some(plugins) = &self.plugins
            && plugins.find(url, PluginKind::Hoster).await.is_some()
        {
            return true;
        }
        self.covered
            .read()
            .is_ok_and(|domains| domains.iter().any(|d| domain_covers(d, host)))
    }

    async fn ingest_links(
        &mut self,
        links: Vec<GrabbedLink>,
        check_online: bool,
        warnings: Vec<String>,
        control: &mut Option<&mut CrawlControl<'_>>,
    ) -> IngestReport {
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

        if check_online && !unique.is_empty() && !is_cancelled(control) {
            unique = check_links_online(
                &self.engine,
                self.plugins.clone(),
                &self.covered,
                unique,
                self.max_concurrent_checks,
                control,
            )
            .await;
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

        let packages = group_into_packages_with_options(
            accepted,
            &self.effective_default_dir(),
            self.plain_default_dir(),
            &self.rules,
            self.special_packages,
        );
        IngestReport {
            packages,
            filtered_out,
            duplicates_skipped,
            warnings,
        }
    }
}

enum DeepExpandOutcome {
    Links(Vec<GrabbedLink>),
    Fallback(Option<String>),
}

struct DynDlcResolver<'a>(&'a dyn DlcKeyResolver);

impl DlcKeyResolver for DynDlcResolver<'_> {
    fn resolve_key(&self, key_block_88: &str) -> Result<[u8; 16], ContainerError> {
        self.0.resolve_key(key_block_88)
    }
}

fn grabbed_from_extracted(item: ExtractedLink) -> GrabbedLink {
    let filename = item
        .suggested_filename
        .unwrap_or_else(|| FALLBACK_FILENAME.to_owned());
    GrabbedLink::new(item.url, item.host, filename)
}

fn build_grabbed_link(
    url: String,
    filename: Option<&str>,
    size: Option<u64>,
    desired_package: Option<&str>,
) -> GrabbedLink {
    let parsed_url = Url::parse(&url).ok();
    let host = parsed_url
        .as_ref()
        .and_then(|u| u.host_str().map(str::to_ascii_lowercase))
        .unwrap_or_default();
    let filename = filename
        .filter(|s| !s.trim().is_empty())
        .map(ToOwned::to_owned)
        .or_else(|| {
            parsed_url
                .as_ref()
                .and_then(|u| u.path_segments()?.rev().find(|s| !s.is_empty()))
                .map(ToOwned::to_owned)
        })
        .unwrap_or_else(|| FALLBACK_FILENAME.to_owned());

    let mut link = GrabbedLink::new(url, host, filename);
    link.file_size = size;
    if let Some(pkg_name) = desired_package.filter(|s| !s.trim().is_empty()) {
        link.desired_package = Some(pkg_name.to_owned());
        link.ignore_special_packages = true;
    }
    link
}

fn links_from_container(doc: &ContainerDocument) -> Vec<GrabbedLink> {
    let mut out = Vec::new();
    for pkg in &doc.packages {
        for item in &pkg.links {
            let mut link = build_grabbed_link(
                item.url.clone(),
                item.filename.as_deref(),
                item.size,
                pkg.name.as_deref(),
            );
            link.passwords = pkg
                .passwords
                .iter()
                .chain(&item.passwords)
                .cloned()
                .collect();
            out.push(link);
        }
    }
    out
}

fn is_cancelled(control: &Option<&mut CrawlControl<'_>>) -> bool {
    control.as_deref().is_some_and(CrawlControl::is_cancelled)
}

fn report_progress(
    control: &Option<&mut CrawlControl<'_>>,
    phase: CrawlPhase,
    done: usize,
    total: usize,
) {
    if let Some(ctrl) = control.as_deref() {
        ctrl.report(phase, done, total);
    }
}

async fn race_cancel<T>(
    control: &mut Option<&mut CrawlControl<'_>>,
    fut: impl Future<Output = T>,
) -> Option<T> {
    let Some(ctrl) = control.as_deref_mut() else {
        return Some(fut.await);
    };
    if ctrl.is_cancelled() {
        return None;
    }
    tokio::select! {
        biased;
        () = ctrl.cancelled() => None,
        res = fut => Some(res),
    }
}

async fn check_links_online(
    engine: &HttpDownloadEngine,
    plugins: Option<Arc<QuickJsHost>>,
    covered: &CoveredDomains,
    links: Vec<GrabbedLink>,
    max_concurrent: usize,
    control: &mut Option<&mut CrawlControl<'_>>,
) -> Vec<GrabbedLink> {
    let sem = Arc::new(Semaphore::new(max_concurrent.max(1)));
    let mut join_set = JoinSet::new();
    let total = links.len();
    // Keep originals in place so aborting mid-flight preserves unchecked links as `Unknown`.
    let mut ordered = links.clone();
    let mut done = 0usize;

    for (idx, mut link) in links.into_iter().enumerate() {
        if link.availability == Availability::Online {
            done += 1;
            continue;
        }
        let engine = engine.clone();
        let plugins = plugins.clone();
        let covered = Arc::clone(covered);
        let sem = Arc::clone(&sem);
        join_set.spawn(async move {
            let Ok(_permit) = sem.acquire_owned().await else {
                return (idx, link);
            };
            check_one(&engine, plugins.as_deref(), &covered, &mut link).await;
            (idx, link)
        });
    }
    report_progress(control, CrawlPhase::Checking, done, total);

    loop {
        let next = race_cancel(control, join_set.join_next()).await;
        match next {
            None => {
                join_set.abort_all();
                break;
            }
            Some(None) => break,
            Some(Some(res)) => {
                if let Ok((idx, link)) = res
                    && let Some(slot) = ordered.get_mut(idx)
                {
                    *slot = link;
                }
                done += 1;
                report_progress(control, CrawlPhase::Checking, done, total);
            }
        }
    }
    ordered
}

/// Hoster plugin if one matches; a multihost-covered domain stays `Unknown` unprobed;
/// otherwise an HTTP probe, handing web pages to `yt-dlp`.
async fn check_one(
    engine: &HttpDownloadEngine,
    plugins: Option<&QuickJsHost>,
    covered: &CoveredDomains,
    link: &mut GrabbedLink,
) {
    if let Some(host) = plugins
        && let Some(manifest) = host.find(&link.url, PluginKind::Hoster).await
    {
        check_hoster(engine, host, manifest.prefer_ytdlp, link).await;
        return;
    }
    if covered
        .read()
        .is_ok_and(|domains| domains.iter().any(|d| domain_covers(d, &link.host)))
    {
        return;
    }
    match engine.probe(&link.url, &[]).await {
        Ok(probe) if is_html(probe.content_type.as_deref()) && ytdlp::available() => {
            match check_ytdlp(engine, &link.url).await {
                Some(result) => apply_check(link, result),
                None => link.availability = Availability::Unknown,
            }
        }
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
        Err(_) => link.availability = Availability::Unknown,
    }
}

async fn check_hoster(
    engine: &HttpDownloadEngine,
    host: &QuickJsHost,
    prefer_ytdlp: bool,
    link: &mut GrabbedLink,
) {
    match host.check_online(&link.url).await {
        Ok(result) => {
            apply_check(link, result);
            if link.availability == Availability::Online && link.file_size.is_none() {
                if prefer_ytdlp
                    && ytdlp::available()
                    && let Some(yt) = check_ytdlp(engine, &link.url).await
                {
                    link.file_size = yt.size_bytes.or(link.file_size);
                }
                if link.file_size.is_none()
                    && let Ok(resolved) = host.resolve_download_probe(&link.url).await
                {
                    let headers: Vec<(String, String)> = resolved.headers.into_iter().collect();
                    link.file_size =
                        probe_media_size(engine, &resolved.url, &headers, resolved.hls).await;
                }
            }
        }
        Err(err) => {
            if prefer_ytdlp
                && ytdlp::available()
                && let Some(yt) = check_ytdlp(engine, &link.url).await
            {
                apply_check(link, yt);
                return;
            }
            tracing::warn!(url = %link.url, %err, "hoster plugin check failed");
            link.availability = Availability::Unknown;
        }
    }
}

async fn check_ytdlp(engine: &HttpDownloadEngine, url: &str) -> Option<OnlineCheckResult> {
    let mut probed = ytdlp::probe_online(url).await.ok()?;
    if probed.check.size_bytes.is_none() {
        let headers: Vec<(String, String)> = probed.headers.into_iter().collect();
        probed.check.size_bytes = probe_media_size(engine, &probed.url, &headers, false).await;
    }
    Some(probed.check)
}

async fn probe_media_size(
    engine: &HttpDownloadEngine,
    url: &str,
    headers: &[(String, String)],
    hls: bool,
) -> Option<u64> {
    if hls || crate::client::is_hls_url(url) {
        return None;
    }
    engine
        .probe(url, headers)
        .await
        .ok()
        .filter(|p| !is_html(p.content_type.as_deref()))
        .and_then(|p| p.content_length)
}

/// `text/html` answers are web pages (media sites), not downloadable files.
#[must_use]
pub fn is_html(content_type: Option<&str>) -> bool {
    content_type.is_some_and(|ct| {
        ct.trim_start()
            .to_ascii_lowercase()
            .starts_with("text/html")
    })
}

fn apply_check(link: &mut GrabbedLink, result: OnlineCheckResult) {
    link.availability = match result.state {
        OnlineState::Online => Availability::Online,
        OnlineState::Offline => Availability::Offline { status: None },
        OnlineState::Unknown => Availability::Unknown,
    };
    link.file_size = result.size_bytes.or(link.file_size);
    if let Some(name) = result.filename.filter(|s| !s.trim().is_empty()) {
        link.file_type = ParsedFilename::parse(&name).file_type();
        link.filename = name;
    }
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
