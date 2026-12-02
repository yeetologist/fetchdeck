use std::collections::{HashMap, HashSet, VecDeque};
use std::future::Future;
use std::path::Path;
use std::sync::{Arc, Mutex};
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
use crate::linkgrabber::extract::extract_urls;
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
const DEFAULT_MAX_CONCURRENT_EXPANDS: usize = 8;
const DEFAULT_MAX_CONCURRENT_PER_HOST: usize = 4;
const MAX_DECRYPTER_DEPTH: usize = 10;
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

/// Incremental `LinkGrabber` update emitted while a crawl is in progress.
#[derive(Debug, Clone)]
pub enum CrawlStreamEvent {
    /// Newly discovered links grouped into packages (staged immediately, before online checks).
    Discovered(Vec<GrabbedPackage>),
    /// Updated metadata for a previously staged link after its online check completed.
    Checked(GrabbedLink),
    /// A previously staged link was dropped by a `LinkFilter` rule after its online check.
    Dropped { url: String },
}

/// Progress reporter and generation-based cancel handle for a single crawl job.
pub struct CrawlControl<'a> {
    on_progress: &'a (dyn Fn(CrawlProgress) + Send + Sync),
    cancel_rx: watch::Receiver<u64>,
    cancel_gen: u64,
    stream_tx: Option<mpsc::UnboundedSender<CrawlStreamEvent>>,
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
            cancel_gen: start_gen,
            stream_tx: None,
        }
    }

    /// Attaches a channel that receives incremental `Discovered` / `Checked` / `Dropped` events.
    #[must_use]
    pub fn with_stream(mut self, tx: mpsc::UnboundedSender<CrawlStreamEvent>) -> Self {
        self.stream_tx = Some(tx);
        self
    }

    fn report(&self, phase: CrawlPhase, done: usize, total: usize) {
        (self.on_progress)(CrawlProgress { phase, done, total });
    }

    fn is_cancelled(&self) -> bool {
        *self.cancel_rx.borrow() > self.cancel_gen
    }

    async fn cancelled(&mut self) {
        let baseline = self.cancel_gen;
        let _ = self.cancel_rx.wait_for(|&g| g > baseline).await;
    }

    /// Advances the cancel baseline to the current generation so a Stop during `Expanding`
    /// transitions into `Checking` while a subsequent Stop aborts `Checking`.
    fn advance_phase_cancel(&mut self) {
        self.cancel_gen = *self.cancel_rx.borrow();
    }

    fn emit_stream(&self, event: CrawlStreamEvent) {
        if let Some(tx) = &self.stream_tx {
            let _ = tx.send(event);
        }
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
    seen_urls: Arc<Mutex<HashSet<String>>>,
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
            seen_urls: Arc::new(Mutex::new(HashSet::new())),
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

    /// Shared handle to the deduplication set so callers can forget URLs without blocking on a crawl.
    #[must_use]
    pub fn seen_urls_handle(&self) -> Arc<Mutex<HashSet<String>>> {
        Arc::clone(&self.seen_urls)
    }

    /// Seeds deduplication state with URLs already in the active download queue or staged table.
    pub fn seed_known_urls<I, S>(&mut self, urls: I)
    where
        I: IntoIterator<Item = S>,
        S: Into<String>,
    {
        let mut seen = self
            .seen_urls
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        for url in urls {
            seen.insert(url.into());
        }
    }

    /// Removes URLs from the deduplication set so removed downloads can be re-added.
    pub fn forget_urls<I, S>(&mut self, urls: I)
    where
        I: IntoIterator<Item = S>,
        S: AsRef<str>,
    {
        let mut seen = self
            .seen_urls
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        for url in urls {
            seen.remove(url.as_ref());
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

    /// Like [`Self::ingest_text_with_options`], with optional live progress reporting,
    /// incremental streaming, and two-stage cancellation (first cancel stops expansion and
    /// checks already-discovered links; a second cancel stops online checks).
    pub async fn ingest_text_controlled(
        &mut self,
        text: &str,
        check_online: bool,
        deep_analyze: bool,
        mut control: Option<&mut CrawlControl<'_>>,
    ) -> IngestReport {
        let expanded = self
            .expand_input_urls(text, deep_analyze, &mut control)
            .await;
        advance_phase_cancel(&mut control);
        self.finalize_discovered_links(
            expanded.links,
            expanded.duplicates_skipped,
            expanded.warnings,
            check_online,
            &mut control,
        )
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

    /// Like [`Self::ingest_container_file`], with optional live progress reporting,
    /// incremental streaming, and cancellation.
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

        let raw_links = links_from_container(&doc);
        let mut batch_seen = HashSet::new();
        let mut duplicates_skipped = 0usize;
        let unique = self.dedup_batch(raw_links, &mut batch_seen, &mut duplicates_skipped);
        self.emit_discovered(&unique, &control);
        advance_phase_cancel(&mut control);
        Ok(self
            .finalize_discovered_links(
                unique,
                duplicates_skipped,
                Vec::new(),
                check_online,
                &mut control,
            )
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

    /// Extracts URLs from `text` and expands them concurrently (deep HTML on initial URLs only,
    /// plus recursive decrypter expansion up to `MAX_DECRYPTER_DEPTH`), streaming newly
    /// discovered links as each task completes.
    async fn expand_input_urls(
        &self,
        text: &str,
        deep_analyze: bool,
        control: &mut Option<&mut CrawlControl<'_>>,
    ) -> ExpandedBatch {
        let extracted = extract_urls(text);
        let mut pending = VecDeque::with_capacity(extracted.len());
        let mut visited_expand = HashSet::with_capacity(extracted.len());
        for item in extracted {
            visited_expand.insert(item.url.clone());
            pending.push_back(ExpandTask {
                url: item.url,
                host: item.host,
                suggested_filename: item.suggested_filename,
                fallback_package: None,
                depth: 0,
                allow_deep_html: true,
                explicit_deep: deep_analyze,
            });
        }

        let mut total = pending.len();
        let mut done = 0usize;
        report_progress(control, CrawlPhase::Expanding, 0, total);

        let mut join_set = JoinSet::new();
        let mut in_flight_by_host: HashMap<String, usize> = HashMap::new();
        let mut discovered = Vec::with_capacity(total);
        let mut batch_seen = HashSet::new();
        let mut duplicates_skipped = 0usize;
        let mut warnings = Vec::new();

        while !pending.is_empty() || !join_set.is_empty() {
            while join_set.len() < DEFAULT_MAX_CONCURRENT_EXPANDS {
                if is_cancelled(control) {
                    pending.clear();
                    break;
                }
                let Some(task) = pop_ready_expand_task(&mut pending, &mut in_flight_by_host) else {
                    break;
                };
                let host = task.host.clone();
                let ctx = ExpandContext {
                    engine: self.engine.clone(),
                    plugins: self.plugins.clone(),
                    covered: Arc::clone(&self.covered),
                    deep_analyze_unknown_html: self.deep_analyze_unknown_html,
                };
                join_set.spawn(async move { (host, expand_task(ctx, task).await) });
            }

            if join_set.is_empty() {
                break;
            }
            match race_cancel(control, join_set.join_next()).await {
                None => {
                    join_set.abort_all();
                    pending.clear();
                    break;
                }
                Some(None) => break,
                Some(Some(res)) => {
                    done += 1;
                    if let Ok((host, outcome)) = res {
                        release_host_slot(&mut in_flight_by_host, &host);
                        warnings.extend(outcome.warnings);
                        for child in outcome.child_tasks {
                            if child.depth <= MAX_DECRYPTER_DEPTH
                                && visited_expand.insert(child.url.clone())
                            {
                                pending.push_back(child);
                                total += 1;
                            }
                        }
                        let unique = self.dedup_batch(
                            outcome.links,
                            &mut batch_seen,
                            &mut duplicates_skipped,
                        );
                        if !unique.is_empty() {
                            self.emit_discovered(&unique, control);
                            discovered.extend(unique);
                        }
                    }
                    report_progress(control, CrawlPhase::Expanding, done, total);
                }
            }
        }

        ExpandedBatch {
            links: discovered,
            duplicates_skipped,
            warnings,
        }
    }

    fn dedup_batch(
        &self,
        links: Vec<GrabbedLink>,
        batch_seen: &mut HashSet<String>,
        duplicates_skipped: &mut usize,
    ) -> Vec<GrabbedLink> {
        let seen = self
            .seen_urls
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut unique = Vec::with_capacity(links.len());
        for link in links {
            if seen.contains(&link.url) || !batch_seen.insert(link.url.clone()) {
                *duplicates_skipped += 1;
                continue;
            }
            unique.push(link);
        }
        unique
    }

    fn emit_discovered(&self, links: &[GrabbedLink], control: &Option<&mut CrawlControl<'_>>) {
        if links.is_empty() {
            return;
        }
        let Some(ctrl) = control.as_deref() else {
            return;
        };
        if ctrl.stream_tx.is_none() {
            return;
        }
        let packages = group_into_packages_with_options(
            links.to_vec(),
            &self.effective_default_dir(),
            self.plain_default_dir(),
            &self.rules,
            self.special_packages,
        );
        if !packages.is_empty() {
            ctrl.emit_stream(CrawlStreamEvent::Discovered(packages));
        }
    }

    async fn finalize_discovered_links(
        &mut self,
        mut unique: Vec<GrabbedLink>,
        duplicates_skipped: usize,
        warnings: Vec<String>,
        check_online: bool,
        control: &mut Option<&mut CrawlControl<'_>>,
    ) -> IngestReport {
        if check_online && !unique.is_empty() && !is_cancelled(control) {
            unique = check_links_online(
                &self.engine,
                self.plugins.clone(),
                &self.covered,
                &self.filter,
                unique,
                self.max_concurrent_checks,
                control,
            )
            .await;
        }

        let mut accepted = Vec::with_capacity(unique.len());
        let mut filtered_out = 0usize;
        let mut accepted_urls = Vec::with_capacity(unique.len());
        for link in unique {
            if evaluate_filter(&self.filter, &link) {
                accepted_urls.push(link.url.clone());
                accepted.push(link);
            } else {
                emit_stream(control, CrawlStreamEvent::Dropped { url: link.url });
                filtered_out += 1;
            }
        }
        {
            let mut seen = self
                .seen_urls
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            seen.extend(accepted_urls);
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

struct ExpandedBatch {
    links: Vec<GrabbedLink>,
    duplicates_skipped: usize,
    warnings: Vec<String>,
}

fn pop_ready_expand_task(
    pending: &mut VecDeque<ExpandTask>,
    in_flight: &mut HashMap<String, usize>,
) -> Option<ExpandTask> {
    let idx = pending.iter().position(|t| {
        t.host.is_empty()
            || in_flight.get(&t.host).copied().unwrap_or(0) < DEFAULT_MAX_CONCURRENT_PER_HOST
    })?;
    let task = pending.remove(idx)?;
    if !task.host.is_empty() {
        *in_flight.entry(task.host.clone()).or_insert(0) += 1;
    }
    Some(task)
}

fn release_host_slot(in_flight: &mut HashMap<String, usize>, host: &str) {
    if !host.is_empty()
        && let Some(count) = in_flight.get_mut(host)
    {
        *count = count.saturating_sub(1);
        if *count == 0 {
            in_flight.remove(host);
        }
    }
}

struct ExpandContext {
    engine: HttpDownloadEngine,
    plugins: Option<Arc<QuickJsHost>>,
    covered: CoveredDomains,
    deep_analyze_unknown_html: bool,
}

struct ExpandTask {
    url: String,
    host: String,
    suggested_filename: Option<String>,
    fallback_package: Option<String>,
    depth: usize,
    allow_deep_html: bool,
    explicit_deep: bool,
}

#[derive(Default)]
struct ExpandOutcome {
    links: Vec<GrabbedLink>,
    child_tasks: Vec<ExpandTask>,
    warnings: Vec<String>,
}

async fn expand_task(ctx: ExpandContext, task: ExpandTask) -> ExpandOutcome {
    let mut outcome = ExpandOutcome::default();
    if task.explicit_deep {
        if deep_scan_into(&ctx, &task, &mut outcome).await {
            return outcome;
        }
        if expand_decrypter_into(&ctx, &task, &mut outcome).await {
            return outcome;
        }
        outcome.links.push(grabbed_from_task(&task));
        return outcome;
    }

    if expand_decrypter_into(&ctx, &task, &mut outcome).await {
        return outcome;
    }

    if task.allow_deep_html
        && ctx.deep_analyze_unknown_html
        && !is_direct_downloadable_url(&task.url)
        && !has_hoster_or_multihost(ctx.plugins.as_deref(), &ctx.covered, &task.url, &task.host)
            .await
        && deep_scan_into(&ctx, &task, &mut outcome).await
    {
        return outcome;
    }

    // Child URLs whose decrypter failed (e.g. non-video site pages) are only kept if downloadable.
    if task.depth == 0
        || is_direct_downloadable_url(&task.url)
        || has_hoster_or_multihost(ctx.plugins.as_deref(), &ctx.covered, &task.url, &task.host)
            .await
    {
        outcome.links.push(grabbed_from_task(&task));
    }
    outcome
}

async fn deep_scan_into(
    ctx: &ExpandContext,
    task: &ExpandTask,
    outcome: &mut ExpandOutcome,
) -> bool {
    match fetch_and_extract_page(ctx.engine.client(), &task.url).await {
        DeepFetchOutcome::Analyzed(res) => {
            let before_links = outcome.links.len();
            let before_children = outcome.child_tasks.len();
            for discovered in res.urls {
                if has_decrypter(ctx.plugins.as_deref(), &discovered).await {
                    outcome
                        .child_tasks
                        .push(child_expand_task(discovered, None, task.depth + 1));
                    continue;
                }
                let host = url_host(&discovered);
                if has_hoster_or_multihost(ctx.plugins.as_deref(), &ctx.covered, &discovered, &host)
                    .await
                    || is_direct_downloadable_url(&discovered)
                {
                    outcome
                        .links
                        .push(build_grabbed_link(discovered, None, None, None));
                }
            }
            outcome.links.len() > before_links || outcome.child_tasks.len() > before_children
        }
        DeepFetchOutcome::NotAnalyzable => false,
        DeepFetchOutcome::Failed(reason) => {
            outcome.warnings.push(reason);
            false
        }
    }
}

async fn expand_decrypter_into(
    ctx: &ExpandContext,
    task: &ExpandTask,
    outcome: &mut ExpandOutcome,
) -> bool {
    let Some(decrypted) = expand_decrypter_url(
        ctx.plugins.as_deref(),
        &task.url,
        task.fallback_package.as_deref(),
    )
    .await
    else {
        return false;
    };
    for link in decrypted {
        if task.depth < MAX_DECRYPTER_DEPTH
            && has_decrypter(ctx.plugins.as_deref(), &link.url).await
        {
            let pkg = link
                .desired_package
                .or_else(|| task.fallback_package.clone());
            outcome
                .child_tasks
                .push(child_expand_task(link.url, pkg, task.depth + 1));
        } else {
            outcome.links.push(link);
        }
    }
    true
}

async fn expand_decrypter_url(
    plugins: Option<&QuickJsHost>,
    url: &str,
    fallback_package: Option<&str>,
) -> Option<Vec<GrabbedLink>> {
    let plugins = plugins?;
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
                let mut link =
                    build_grabbed_link(entry.url, entry.filename.as_deref(), entry.size_bytes, pkg);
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

async fn has_decrypter(plugins: Option<&QuickJsHost>, url: &str) -> bool {
    let Some(plugins) = plugins else {
        return false;
    };
    plugins.find(url, PluginKind::Decrypter).await.is_some()
}

async fn has_hoster_or_multihost(
    plugins: Option<&QuickJsHost>,
    covered: &CoveredDomains,
    url: &str,
    host: &str,
) -> bool {
    if let Some(plugins) = plugins
        && plugins.find(url, PluginKind::Hoster).await.is_some()
    {
        return true;
    }
    covered
        .read()
        .is_ok_and(|domains| domains.iter().any(|d| domain_covers(d, host)))
}

fn child_expand_task(url: String, fallback_package: Option<String>, depth: usize) -> ExpandTask {
    let host = url_host(&url);
    ExpandTask {
        url,
        host,
        suggested_filename: None,
        fallback_package,
        depth,
        allow_deep_html: false,
        explicit_deep: false,
    }
}

fn url_host(url: &str) -> String {
    Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(str::to_ascii_lowercase))
        .unwrap_or_default()
}

fn grabbed_from_task(task: &ExpandTask) -> GrabbedLink {
    let filename = task
        .suggested_filename
        .clone()
        .unwrap_or_else(|| FALLBACK_FILENAME.to_owned());
    let mut link = GrabbedLink::new(task.url.clone(), task.host.clone(), filename);
    if let Some(pkg) = task
        .fallback_package
        .as_deref()
        .filter(|s| !s.trim().is_empty())
    {
        link.desired_package = Some(pkg.to_owned());
        link.ignore_special_packages = true;
    }
    link
}

fn evaluate_filter(filter: &LinkFilterEngine, link: &GrabbedLink) -> bool {
    let ctx = FilterContext {
        url: &link.url,
        host: &link.host,
        filename: &link.filename,
        file_size: link.file_size,
        file_type: link.file_type,
    };
    matches!(filter.evaluate(&ctx), FilterDecision::Accept)
}

struct DynDlcResolver<'a>(&'a dyn DlcKeyResolver);

impl DlcKeyResolver for DynDlcResolver<'_> {
    fn resolve_key(&self, key_block_88: &str) -> Result<[u8; 16], ContainerError> {
        self.0.resolve_key(key_block_88)
    }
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

fn advance_phase_cancel(control: &mut Option<&mut CrawlControl<'_>>) {
    if let Some(ctrl) = control.as_deref_mut() {
        ctrl.advance_phase_cancel();
    }
}

fn emit_stream(control: &Option<&mut CrawlControl<'_>>, event: CrawlStreamEvent) {
    if let Some(ctrl) = control.as_deref() {
        ctrl.emit_stream(event);
    }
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
    filter: &LinkFilterEngine,
    links: Vec<GrabbedLink>,
    max_concurrent: usize,
    control: &mut Option<&mut CrawlControl<'_>>,
) -> Vec<GrabbedLink> {
    let global_sem = Arc::new(Semaphore::new(max_concurrent.max(1)));
    let per_host_cap = max_concurrent.clamp(1, DEFAULT_MAX_CONCURRENT_PER_HOST);
    let mut host_sems: HashMap<String, Arc<Semaphore>> = HashMap::new();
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
        let global_sem = Arc::clone(&global_sem);
        let host_sem = (!link.host.is_empty()).then(|| {
            Arc::clone(
                host_sems
                    .entry(link.host.clone())
                    .or_insert_with(|| Arc::new(Semaphore::new(per_host_cap))),
            )
        });
        join_set.spawn(async move {
            // Acquire per-host permit before global permit so one busy host cannot starve others.
            let _host_permit = match host_sem {
                Some(sem) => match sem.acquire_owned().await {
                    Ok(permit) => Some(permit),
                    Err(_) => return (idx, link),
                },
                None => None,
            };
            let Ok(_global_permit) = global_sem.acquire_owned().await else {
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
                    if evaluate_filter(filter, &link) {
                        emit_stream(control, CrawlStreamEvent::Checked(link.clone()));
                    } else {
                        emit_stream(
                            control,
                            CrawlStreamEvent::Dropped {
                                url: link.url.clone(),
                            },
                        );
                    }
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
        check_hoster(engine, host, &manifest.id, manifest.prefer_ytdlp, link).await;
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
    plugin_id: &str,
    prefer_ytdlp: bool,
    link: &mut GrabbedLink,
) {
    match host.check_online_by_id(plugin_id, &link.url).await {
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
