mod remote;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Weak};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
pub use fetchdeck_plugin_rt::CaptchaChallenge;
use fetchdeck_plugin_rt::{
    AccountErrorKind, ContentCipher, Credentials, PluginError, PluginKind, PluginManifest,
    QuickJsHost, ResolvedDownload, ytdlp,
};
use serde::{Deserialize, Serialize};
use thiserror::Error;
use tokio::sync::{Mutex, Notify, RwLock, broadcast, mpsc, oneshot, watch};
use url::Url;

use self::remote::RemoteCore;

use crate::engine::byte_map::ByteRangeSnapshot;
use crate::engine::fs_util::{
    RelocateOutcome, hls_sidecar_path_for, part_path_for, relocate_file, relocate_part_file,
};
use crate::engine::http::{
    CtrCipher, DEFAULT_USER_AGENT, DownloadControl, DownloadError, DownloadOutcome,
    DownloadProgress, DownloadRequest, HttpDownloadEngine,
};
use crate::engine::throttle::BandwidthLimiter;
use crate::extract::detect::group_archive_sets;
use crate::extract::unpack::{ExtractReport, extract_set_with_subfolder};
use crate::folderwatch::{FolderWatchConfig, spawn as spawn_folder_watch_task};
use crate::hosterrules::{parallel_limit_reached, rule_for};
use crate::linkgrabber::rules::SpecialPackageOptions;
pub use crate::linkgrabber::service::CrawlerStatus;
use crate::linkgrabber::service::{
    CrawlControl, CrawlPhase, CrawlProgress, CrawlStreamEvent, IngestReport, LinkGrabberError,
    LinkGrabberService, is_html, spawn_clipboard_watcher,
};
use crate::linkgrabber::{
    Availability, CoveredDomains, GrabbedLink, GrabbedPackage, OFFLINE_PACKAGE_NAME,
    VARIOUS_PACKAGE_NAME, domain_covers, is_special_package_name,
};
use crate::power;
use crate::proxy::{ProxyRule, selector};
use crate::solvers;
use crate::storage::{
    AccountStatus, AccountView, AppConfig, CollisionPolicy, DownloadItemRecord,
    DownloadPackageRecord, DownloadStatus, QueueStore, StagedLinkRecord, StorageError,
};
use crate::updater::{PluginChannel, UpdateError, UpdateReport};

const PROGRESS_INTERVAL: Duration = Duration::from_millis(250);
const STREAM_FLUSH_INTERVAL: Duration = Duration::from_millis(150);
const STATS_INTERVAL: Duration = Duration::from_secs(1);
const CLIPBOARD_POLL: Duration = Duration::from_secs(1);
const PLUGIN_UPDATE_INTERVAL: Duration = Duration::from_hours(6);
const EVENT_CAPACITY: usize = 1024;
const FALLBACK_FILENAME: &str = "download.bin";
const MAX_SESSION_BYTES: usize = 64 * 1024;
const HOST_PARK: Duration = Duration::from_mins(5);

#[derive(Debug, Error)]
pub enum CoreError {
    #[error(transparent)]
    Storage(#[from] StorageError),
    #[error(transparent)]
    Download(#[from] DownloadError),
    #[error(transparent)]
    LinkGrabber(#[from] LinkGrabberError),
    #[error(transparent)]
    Update(#[from] UpdateError),
    #[error("invalid input: {0}")]
    InvalidInput(String),
    #[error("not found: {0}")]
    NotFound(String),
    #[error("remote API error: {0}")]
    Remote(String),
    #[error("could not delete files: {0}")]
    DeleteFiles(String),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum CoreEvent {
    ItemProgress {
        item_id: String,
        done: u64,
        total: Option<u64>,
        speed: u64,
    },
    ItemState {
        item_id: String,
        status: DownloadStatus,
        error: Option<String>,
    },
    PackageExtracted {
        package_id: String,
        archive: String,
        result: Result<ExtractReport, String>,
    },
    LinkGrabberChanged,
    DownloadsChanged,
    AccountsChanged,
    CaptchaChanged,
    Stats {
        speed: u64,
        active: usize,
    },
    CrawlerStatus(CrawlerStatus),
    Resync,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CaptchaRequest {
    pub id: String,
    pub plugin: String,
    pub challenge: CaptchaChallenge,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PackageSnapshot {
    pub package: DownloadPackageRecord,
    pub items: Vec<DownloadItemRecord>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PropertiesUpdate {
    pub package_name: String,
    pub download_folder: String,
    #[serde(default)]
    pub filename: Option<String>,
    #[serde(default)]
    pub passwords: Vec<String>,
    pub auto_extract: Option<bool>,
}

#[derive(Clone)]
pub struct CoreClient {
    inner: Inner,
    clipboard_links: broadcast::Sender<String>,
}

#[derive(Clone)]
enum Inner {
    Local(Arc<LocalCore>),
    Remote(Arc<RemoteCore>),
}

type PendingCaptcha = (CaptchaRequest, oneshot::Sender<Option<String>>);

struct LocalCore {
    store: Mutex<QueueStore>,
    engine: HttpDownloadEngine,
    limiter: BandwidthLimiter,
    grabber: Mutex<LinkGrabberService>,
    plugins: Option<Arc<QuickJsHost>>,
    config: RwLock<AppConfig>,
    events: broadcast::Sender<CoreEvent>,
    wake: Arc<Notify>,
    state: Mutex<State>,
    live: std::sync::Mutex<HashMap<String, DownloadProgress>>,
    clipboard: watch::Sender<bool>,
    folder_watch: watch::Sender<FolderWatchConfig>,
    logged_in_accounts: Mutex<HashSet<String>>,
    covered: CoveredDomains,
    parked: std::sync::Mutex<HashMap<(String, String), Instant>>,
    captchas: std::sync::Mutex<HashMap<String, PendingCaptcha>>,
    plugin_channel: std::sync::Mutex<PluginChannel>,
    plugin_auto: watch::Sender<bool>,
    plugin_update_lock: Mutex<()>,
    keeping_awake: AtomicBool,
    downloading: AtomicBool,
    keep_awake_setting: AtomicBool,
    proxies: Arc<std::sync::RwLock<Vec<ProxyRule>>>,
    power: std::sync::Mutex<Option<power::Handle>>,
    shutdown_when_done: AtomicBool,
    shutdown_action: std::sync::Mutex<Arc<ShutdownAction>>,
    crawl: std::sync::Mutex<CrawlState>,
    crawl_cancel: watch::Sender<u64>,
    seen_urls: Arc<std::sync::Mutex<HashSet<String>>>,
}

#[derive(Default)]
struct CrawlState {
    cancel_gen: u64,
    queued: usize,
    active: bool,
    phase: Option<CrawlPhase>,
    done: usize,
    total: usize,
}

impl CrawlState {
    const fn snapshot(&self) -> CrawlerStatus {
        CrawlerStatus {
            active: self.active,
            phase: self.phase,
            done: self.done,
            total: self.total,
            queued: self.queued,
        }
    }
}

struct CrawlQueueGuard {
    core: Arc<LocalCore>,
    pending: bool,
}

impl Drop for CrawlQueueGuard {
    fn drop(&mut self) {
        if !self.pending {
            return;
        }
        let snap = self.core.crawl.lock().ok().map(|mut s| {
            s.queued = s.queued.saturating_sub(1);
            s.snapshot()
        });
        if let Some(snap) = snap {
            self.core.emit(CoreEvent::CrawlerStatus(snap));
        }
    }
}

struct CrawlActiveGuard {
    core: Arc<LocalCore>,
}

impl Drop for CrawlActiveGuard {
    fn drop(&mut self) {
        let snap = self.core.crawl.lock().ok().map(|mut s| {
            s.active = false;
            s.phase = None;
            s.done = 0;
            s.total = 0;
            s.snapshot()
        });
        if let Some(snap) = snap {
            self.core.emit(CoreEvent::CrawlerStatus(snap));
        }
    }
}

type ShutdownAction = dyn Fn() + Send + Sync;

#[derive(Default)]
struct State {
    running: bool,
    active: HashMap<String, ActiveItem>,
}

struct ActiveItem {
    control: watch::Sender<DownloadControl>,
    host: String,
}

enum Finish {
    Done(DownloadOutcome),
    Paused,
    Cancelled,
    Failed(String),
}

fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}

fn new_id() -> String {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    format!("{:x}-{:x}", now(), COUNTER.fetch_add(1, Ordering::Relaxed))
}

fn proxied_client(
    proxies: &Arc<std::sync::RwLock<Vec<ProxyRule>>>,
) -> Result<reqwest::Client, DownloadError> {
    let pick = selector(Arc::clone(proxies));
    reqwest::Client::builder()
        .user_agent(DEFAULT_USER_AGENT)
        .connect_timeout(Duration::from_secs(30))
        .proxy(reqwest::Proxy::custom(move |url| pick(url)))
        .build()
        .map_err(DownloadError::Http)
}

impl Drop for LocalCore {
    fn drop(&mut self) {
        self.wake.notify_one();
    }
}

impl CoreClient {
    pub async fn new(
        store: QueueStore,
        plugins: Option<Arc<QuickJsHost>>,
    ) -> Result<Self, CoreError> {
        let config = store.load_config().await?;
        let known = recover(&store).await?;
        let limiter = BandwidthLimiter::new(config.speed_limit_bytes_per_sec);
        let proxies = Arc::new(std::sync::RwLock::new(config.proxies.clone()));
        let plugin_flags = config.plugin_flags.clone();
        let engine = HttpDownloadEngine::with_client(proxied_client(&proxies)?, limiter.clone());
        let mut grabber =
            LinkGrabberService::new(engine.clone(), config.default_download_dir.clone());
        grabber.set_subfolder_by_package(config.subfolder_by_package);
        grabber.set_deep_analyze_unknown_html(config.deep_analyze_unknown_html);
        grabber.set_special_packages(special_options(&config));
        grabber.set_dlc_key_service_url(config.dlc_key_service_url.clone());
        if let Some(host) = &plugins {
            grabber = grabber.with_plugins(Arc::clone(host));
        }
        let covered = CoveredDomains::default();
        grabber = grabber.with_covered_domains(Arc::clone(&covered));
        grabber.seed_known_urls(known);
        let seen_urls = grabber.seen_urls_handle();
        let (events, _) = broadcast::channel(EVENT_CAPACITY);
        let (clipboard, _) = watch::channel(config.clipboard_monitor_enabled);
        let (folder_watch, _) = watch::channel(FolderWatchConfig::from_config(&config));
        let (plugin_auto, _) = watch::channel(config.plugin_auto_update);
        let (crawl_cancel, _) = watch::channel(0u64);
        let keep_awake_setting = AtomicBool::new(config.keep_awake_while_downloading);
        let inner = Arc::new(LocalCore {
            store: Mutex::new(store),
            engine,
            limiter,
            grabber: Mutex::new(grabber),
            plugins,
            config: RwLock::new(config),
            events,
            wake: Arc::new(Notify::new()),
            state: Mutex::new(State::default()),
            live: std::sync::Mutex::new(HashMap::new()),
            clipboard,
            folder_watch,
            logged_in_accounts: Mutex::new(HashSet::new()),
            covered,
            parked: std::sync::Mutex::new(HashMap::new()),
            captchas: std::sync::Mutex::new(HashMap::new()),
            plugin_channel: std::sync::Mutex::new(PluginChannel::production()?),
            plugin_auto,
            plugin_update_lock: Mutex::new(()),
            keeping_awake: AtomicBool::new(false),
            downloading: AtomicBool::new(false),
            keep_awake_setting,
            proxies,
            power: std::sync::Mutex::new(None),
            shutdown_when_done: AtomicBool::new(false),
            shutdown_action: std::sync::Mutex::new(Arc::new(power::system_shutdown as fn())),
            crawl: std::sync::Mutex::new(CrawlState::default()),
            crawl_cancel,
            seen_urls,
        });
        if let Some(host) = &inner.plugins {
            let weak = Arc::downgrade(&inner);
            host.set_captcha_solver(Arc::new(move |plugin, challenge| {
                let weak = weak.clone();
                Box::pin(solve_via_broker(weak, plugin, challenge))
            }));
            host.set_proxy_selector(Some(selector(Arc::clone(&inner.proxies))));
            host.set_flags(plugin_flags);
        }
        inner.refresh_covered().await;
        spawn_queue_loop(Arc::downgrade(&inner), Arc::clone(&inner.wake));
        spawn_stats(Arc::downgrade(&inner));
        Ok(Self {
            clipboard_links: broadcast::channel(16).0,
            inner: Inner::Local(inner),
        })
    }

    pub async fn connect(base: Url, token: String) -> Result<Self, CoreError> {
        let remote = RemoteCore::connect(base, token).await?;
        Ok(Self {
            clipboard_links: broadcast::channel(16).0,
            inner: Inner::Remote(Arc::new(remote)),
        })
    }

    #[must_use]
    pub fn clipboard_links(&self) -> broadcast::Receiver<String> {
        self.clipboard_links.subscribe()
    }

    #[must_use]
    pub fn subscribe(&self) -> broadcast::Receiver<CoreEvent> {
        match &self.inner {
            Inner::Local(local) => local.events.subscribe(),
            Inner::Remote(remote) => remote.subscribe(),
        }
    }

    pub async fn downloads(&self) -> Result<Vec<PackageSnapshot>, CoreError> {
        let local = match &self.inner {
            Inner::Remote(remote) => return remote.downloads().await,
            Inner::Local(local) => local,
        };
        let store = local.store.lock().await;
        let mut out = Vec::new();
        for package in store.list_packages().await? {
            let items = store.list_items_by_package(&package.id).await?;
            out.push(PackageSnapshot { package, items });
        }
        Ok(out)
    }

    pub async fn link_grabber(&self) -> Result<Vec<StagedLinkRecord>, CoreError> {
        match &self.inner {
            Inner::Remote(remote) => remote.link_grabber().await,
            Inner::Local(local) => Ok(local.store.lock().await.list_staged_links().await?),
        }
    }

    pub async fn crawler_status(&self) -> Result<CrawlerStatus, CoreError> {
        match &self.inner {
            Inner::Remote(remote) => remote.crawler_status().await,
            Inner::Local(local) => Ok(local.crawler_status()),
        }
    }

    pub async fn cancel_crawl(&self) -> Result<(), CoreError> {
        match &self.inner {
            Inner::Remote(remote) => remote.cancel_crawl().await,
            Inner::Local(local) => {
                local.cancel_crawl();
                Ok(())
            }
        }
    }

    pub async fn add_links(&self, text: &str) -> Result<IngestReport, CoreError> {
        self.add_links_with_options(text, false).await
    }

    pub async fn add_links_with_options(
        &self,
        text: &str,
        deep: bool,
    ) -> Result<IngestReport, CoreError> {
        let local = match &self.inner {
            Inner::Remote(remote) => return remote.add_links_with_options(text, deep).await,
            Inner::Local(local) => local,
        };
        let Some((mut grabber, _active, my_gen)) = local.acquire_crawl(CrawlPhase::Expanding).await
        else {
            return Ok(IngestReport::default());
        };
        let effective_dir = grabber.effective_default_dir();
        let plain_dir = grabber.plain_default_dir().to_owned();
        let options = grabber.special_packages();
        let (stream_tx, stream_rx) = mpsc::unbounded_channel();
        let consumer = spawn_crawl_stream_consumer(
            Arc::clone(local),
            stream_rx,
            effective_dir,
            plain_dir,
            options,
        );
        let on_progress = |p| local.update_crawl_progress(p);
        let mut control = CrawlControl::new(&on_progress, local.crawl_cancel.subscribe(), my_gen)
            .with_stream(stream_tx);
        let mut report = grabber
            .ingest_text_controlled(text, true, deep, Some(&mut control))
            .await;
        drop(control);
        drop(grabber);
        if let Ok(res) = consumer.await {
            let placements = res?;
            apply_staged_placements(&mut report, &placements);
        }
        Ok(report)
    }

    pub async fn add_container(&self, path: &Path) -> Result<IngestReport, CoreError> {
        let local = match &self.inner {
            Inner::Remote(remote) => return remote.add_container(path).await,
            Inner::Local(local) => local,
        };
        let Some((mut grabber, _active, my_gen)) = local.acquire_crawl(CrawlPhase::Decoding).await
        else {
            return Ok(IngestReport::default());
        };
        let effective_dir = grabber.effective_default_dir();
        let plain_dir = grabber.plain_default_dir().to_owned();
        let options = grabber.special_packages();
        let (stream_tx, stream_rx) = mpsc::unbounded_channel();
        let consumer = spawn_crawl_stream_consumer(
            Arc::clone(local),
            stream_rx,
            effective_dir,
            plain_dir,
            options,
        );
        let on_progress = |p| local.update_crawl_progress(p);
        let mut control = CrawlControl::new(&on_progress, local.crawl_cancel.subscribe(), my_gen)
            .with_stream(stream_tx);
        let report_res = grabber
            .ingest_container_controlled(path, true, Some(&mut control))
            .await;
        drop(control);
        drop(grabber);
        let placements = match consumer.await {
            Ok(res) => Some(res?),
            Err(_) => None,
        };
        let mut report = report_res?;
        if let Some(placements) = placements {
            apply_staged_placements(&mut report, &placements);
        }
        Ok(report)
    }

    pub async fn confirm(&self, package_names: &[String]) -> Result<Vec<String>, CoreError> {
        match &self.inner {
            Inner::Remote(remote) => remote.confirm(package_names).await,
            Inner::Local(local) => local.confirm(package_names).await,
        }
    }

    pub async fn confirm_links(&self, link_ids: &[String]) -> Result<Vec<String>, CoreError> {
        if link_ids.is_empty() {
            return Ok(Vec::new());
        }
        match &self.inner {
            Inner::Remote(remote) => remote.confirm_links(link_ids).await,
            Inner::Local(local) => local.confirm_links(link_ids).await,
        }
    }

    pub async fn update_staged_properties(
        &self,
        package_name: &str,
        link_id: Option<&str>,
        update: PropertiesUpdate,
    ) -> Result<(), CoreError> {
        match &self.inner {
            Inner::Remote(remote) => {
                remote
                    .update_staged_properties(package_name, link_id, update)
                    .await
            }
            Inner::Local(local) => {
                local
                    .update_staged_properties(package_name, link_id, update)
                    .await
            }
        }
    }

    pub async fn update_download_properties(
        &self,
        package_id: &str,
        item_id: Option<&str>,
        update: PropertiesUpdate,
    ) -> Result<(), CoreError> {
        match &self.inner {
            Inner::Remote(remote) => {
                remote
                    .update_download_properties(package_id, item_id, update)
                    .await
            }
            Inner::Local(local) => {
                local
                    .update_download_properties(package_id, item_id, update)
                    .await
            }
        }
    }

    pub async fn confirm_all(&self) -> Result<Vec<String>, CoreError> {
        let staged = self.link_grabber().await?;
        let mut names: Vec<String> = Vec::new();
        for record in staged {
            if !names.contains(&record.package_name) {
                names.push(record.package_name);
            }
        }
        self.confirm(&names).await
    }

    pub async fn start_all(&self) -> Result<(), CoreError> {
        match &self.inner {
            Inner::Remote(remote) => remote.start_all().await,
            Inner::Local(local) => local.requeue(None, &[DownloadStatus::Paused]).await,
        }
    }

    pub async fn pause_all(&self) {
        let local = match &self.inner {
            Inner::Remote(remote) => {
                remote.pause_all().await;
                return;
            }
            Inner::Local(local) => local,
        };
        let mut state = local.state.lock().await;
        state.running = false;
        for item in state.active.values() {
            item.control.send_replace(DownloadControl::Pause);
        }
    }

    pub async fn start(&self, package_id: &str) -> Result<(), CoreError> {
        match &self.inner {
            Inner::Remote(remote) => remote.start(package_id).await,
            Inner::Local(local) => {
                local
                    .requeue(
                        Some(package_id),
                        &[DownloadStatus::Paused, DownloadStatus::Failed],
                    )
                    .await
            }
        }
    }

    pub async fn pause(&self, package_id: &str) -> Result<(), CoreError> {
        let core = match &self.inner {
            Inner::Remote(remote) => return remote.pause(package_id).await,
            Inner::Local(local) => local,
        };
        let state = core.state.lock().await;
        let items = core
            .store
            .lock()
            .await
            .list_items_by_package(package_id)
            .await?;
        for item in items {
            if let Some(item) = state.active.get(&item.id) {
                item.control.send_replace(DownloadControl::Pause);
            } else if item.status == DownloadStatus::Queued {
                core.set_status(&item.id, DownloadStatus::Paused, None)
                    .await?;
            }
        }
        Ok(())
    }

    pub async fn reorder_packages(&self, package_ids: &[String]) -> Result<(), CoreError> {
        if package_ids.is_empty() {
            return Ok(());
        }
        let core = match &self.inner {
            Inner::Remote(remote) => return remote.reorder_packages(package_ids).await,
            Inner::Local(local) => local,
        };
        core.store
            .lock()
            .await
            .reorder_packages(package_ids)
            .await?;
        core.emit(CoreEvent::DownloadsChanged);
        Ok(())
    }

    pub async fn reorder_staged_packages(&self, names: &[String]) -> Result<(), CoreError> {
        if names.is_empty() {
            return Ok(());
        }
        let core = match &self.inner {
            Inner::Remote(remote) => return remote.reorder_staged_packages(names).await,
            Inner::Local(local) => local,
        };
        core.store
            .lock()
            .await
            .reorder_staged_packages(names)
            .await?;
        core.emit(CoreEvent::LinkGrabberChanged);
        Ok(())
    }

    pub async fn reorder_items(&self, ids: &[String], staged: bool) -> Result<(), CoreError> {
        if ids.is_empty() {
            return Ok(());
        }
        let core = match &self.inner {
            Inner::Remote(remote) => return remote.reorder_items(ids, staged).await,
            Inner::Local(local) => local,
        };
        let store = core.store.lock().await;
        if staged {
            store.reorder_staged_links(ids).await?;
        } else {
            store.reorder_items(ids).await?;
        }
        drop(store);
        core.emit(if staged {
            CoreEvent::LinkGrabberChanged
        } else {
            CoreEvent::DownloadsChanged
        });
        Ok(())
    }

    pub async fn remove(&self, package_id: &str, delete_files: bool) -> Result<(), CoreError> {
        let core = match &self.inner {
            Inner::Remote(remote) => return remote.remove(package_id, delete_files).await,
            Inner::Local(local) => local,
        };
        let ids: Vec<String> = core
            .store
            .lock()
            .await
            .list_items_by_package(package_id)
            .await?
            .into_iter()
            .map(|item| item.id)
            .collect();
        let result = core.remove_items(&ids, delete_files).await;
        core.store.lock().await.delete_package(package_id).await?;
        core.emit(CoreEvent::DownloadsChanged);
        result
    }

    pub async fn remove_items(&self, ids: &[String], delete_files: bool) -> Result<(), CoreError> {
        match &self.inner {
            Inner::Remote(remote) => remote.remove_items(ids, delete_files).await,
            Inner::Local(local) => local.remove_items(ids, delete_files).await,
        }
    }

    pub async fn remove_finished(&self) -> Result<(), CoreError> {
        let local = match &self.inner {
            Inner::Remote(remote) => return remote.remove_finished().await,
            Inner::Local(local) => local,
        };
        let ids: Vec<String> = self
            .downloads()
            .await?
            .into_iter()
            .flat_map(|snapshot| snapshot.items)
            .filter(|item| item.status == DownloadStatus::Completed)
            .map(|item| item.id)
            .collect();
        local.remove_items(&ids, false).await
    }

    pub async fn remove_staged(&self, ids: &[String]) -> Result<(), CoreError> {
        if ids.is_empty() {
            return Ok(());
        }
        let core = match &self.inner {
            Inner::Remote(remote) => return remote.remove_staged(ids).await,
            Inner::Local(local) => local,
        };
        let urls: Vec<String> = {
            let store = core.store.lock().await;
            let urls = store
                .list_staged_links()
                .await?
                .into_iter()
                .filter(|record| ids.contains(&record.id))
                .map(|record| record.link.url)
                .collect();
            store.delete_staged_links(ids).await?;
            urls
        };
        core.forget_urls(&urls);
        core.emit(CoreEvent::LinkGrabberChanged);
        Ok(())
    }

    #[must_use]
    pub async fn config(&self) -> AppConfig {
        match &self.inner {
            Inner::Remote(remote) => remote.config().await,
            Inner::Local(local) => local.config.read().await.clone(),
        }
    }

    pub async fn update_config(&self, config: AppConfig) -> Result<(), CoreError> {
        let core = match &self.inner {
            Inner::Remote(remote) => return remote.update_config(config).await,
            Inner::Local(local) => local,
        };
        core.store.lock().await.save_config(&config, now()).await?;
        core.limiter.set_limit(config.speed_limit_bytes_per_sec);
        core.clipboard
            .send_replace(config.clipboard_monitor_enabled);
        core.folder_watch
            .send_replace(FolderWatchConfig::from_config(&config));
        let auto = config.plugin_auto_update;
        core.plugin_auto
            .send_if_modified(|v| std::mem::replace(v, auto) != auto);
        let (old_dir, new_dir, old_plain, new_plain) = {
            let mut grabber = core.grabber.lock().await;
            let old_dir = grabber.effective_default_dir();
            let old_plain = grabber.plain_default_dir().to_owned();
            grabber.set_default_download_dir(config.default_download_dir.clone());
            grabber.set_subfolder_by_package(config.subfolder_by_package);
            grabber.set_deep_analyze_unknown_html(config.deep_analyze_unknown_html);
            grabber.set_special_packages(special_options(&config));
            grabber.set_dlc_key_service_url(config.dlc_key_service_url.clone());
            (
                old_dir,
                grabber.effective_default_dir(),
                old_plain,
                grabber.plain_default_dir().to_owned(),
            )
        };
        if old_dir != new_dir || old_plain != new_plain {
            core.retarget_staged_folders(&old_dir, &new_dir, &old_plain, &new_plain)
                .await?;
        }
        core.keep_awake_setting
            .store(config.keep_awake_while_downloading, Ordering::Relaxed);
        if let Ok(mut rules) = core.proxies.write() {
            rules.clone_from(&config.proxies);
        }
        if let Some(host) = &core.plugins {
            host.set_proxy_selector(Some(selector(Arc::clone(&core.proxies))));
            host.set_flags(config.plugin_flags.clone());
        }
        *core.config.write().await = config;
        core.refresh_keep_awake(core.downloading.load(Ordering::Relaxed));
        core.wake.notify_one();
        Ok(())
    }

    pub async fn set_speed_limit(&self, bytes_per_sec: Option<u64>) -> Result<(), CoreError> {
        let mut config = self.config().await;
        config.speed_limit_bytes_per_sec = bytes_per_sec;
        self.update_config(config).await
    }

    pub async fn set_max_concurrent(&self, max: usize) -> Result<(), CoreError> {
        let mut config = self.config().await;
        config.max_concurrent_downloads = max.max(1);
        self.update_config(config).await
    }

    pub async fn set_clipboard_monitor(&self, enabled: bool) -> Result<(), CoreError> {
        let mut config = self.config().await;
        config.clipboard_monitor_enabled = enabled;
        self.update_config(config).await
    }

    pub async fn accounts(&self) -> Result<Vec<AccountView>, CoreError> {
        match &self.inner {
            Inner::Remote(remote) => remote.accounts().await,
            Inner::Local(local) => Ok(local.store.lock().await.list_accounts().await?),
        }
    }

    pub async fn account_hosters(&self) -> Result<Vec<String>, CoreError> {
        match &self.inner {
            Inner::Remote(remote) => remote.account_hosters().await,
            Inner::Local(local) => Ok(local.account_hosters().await),
        }
    }

    pub async fn add_account(
        &self,
        hoster: &str,
        username: &str,
        password: &str,
    ) -> Result<AccountView, CoreError> {
        let local = match &self.inner {
            Inner::Remote(remote) => return remote.add_account(hoster, username, password).await,
            Inner::Local(local) => local,
        };
        if !local.account_hosters().await.iter().any(|id| id == hoster) {
            return Err(CoreError::InvalidInput(format!(
                "hoster {hoster} does not support accounts"
            )));
        }
        let id = new_id();
        local
            .store
            .lock()
            .await
            .insert_account(&id, hoster, username, password, now())
            .await?;
        let mut creds = Credentials {
            username: username.to_owned(),
            password: password.to_owned(),
            session: None,
        };
        let view = local.login_and_record(&id, hoster, &mut creds).await?;
        local.accounts_changed().await;
        Ok(view)
    }

    pub async fn remove_account(&self, id: &str) -> Result<(), CoreError> {
        let local = match &self.inner {
            Inner::Remote(remote) => return remote.remove_account(id).await,
            Inner::Local(local) => local,
        };
        if !local.store.lock().await.delete_account(id).await? {
            return Err(CoreError::NotFound(format!("account {id} not found")));
        }
        local.logged_in_accounts.lock().await.remove(id);
        if let Some(host) = &local.plugins {
            host.forget_account(id).await;
        }
        local.accounts_changed().await;
        Ok(())
    }

    pub async fn set_account_enabled(&self, id: &str, enabled: bool) -> Result<(), CoreError> {
        let local = match &self.inner {
            Inner::Remote(remote) => return remote.set_account_enabled(id, enabled).await,
            Inner::Local(local) => local,
        };
        if !local
            .store
            .lock()
            .await
            .set_account_enabled(id, enabled)
            .await?
        {
            return Err(CoreError::NotFound(format!("account {id} not found")));
        }
        local.accounts_changed().await;
        Ok(())
    }

    pub async fn recheck_account(&self, id: &str) -> Result<AccountView, CoreError> {
        let local = match &self.inner {
            Inner::Remote(remote) => return remote.recheck_account(id).await,
            Inner::Local(local) => local,
        };
        let (account, mut creds) = {
            let store = local.store.lock().await;
            let account = store
                .get_account(id)
                .await?
                .ok_or_else(|| CoreError::NotFound(format!("account {id} not found")))?;
            let creds = store
                .account_credentials(id)
                .await?
                .ok_or_else(|| CoreError::NotFound(format!("account {id} not found")))?;
            (account, creds)
        };
        let view = local
            .login_and_record(id, &account.hoster, &mut creds)
            .await?;
        local.accounts_changed().await;
        Ok(view)
    }

    pub async fn captchas(&self) -> Result<Vec<CaptchaRequest>, CoreError> {
        let local = match &self.inner {
            Inner::Remote(remote) => return remote.captchas().await,
            Inner::Local(local) => local,
        };
        let mut list: Vec<CaptchaRequest> = local.captchas.lock().map_or_else(
            |_| Vec::new(),
            |map| map.values().map(|(req, _)| req.clone()).collect(),
        );
        list.sort_by(|a, b| {
            a.created_at
                .cmp(&b.created_at)
                .then_with(|| a.id.cmp(&b.id))
        });
        Ok(list)
    }

    pub async fn solve_captcha(&self, id: &str, answer: Option<String>) -> Result<(), CoreError> {
        let local = match &self.inner {
            Inner::Remote(remote) => return remote.solve_captcha(id, answer).await,
            Inner::Local(local) => local,
        };
        let tx = local
            .captchas
            .lock()
            .ok()
            .and_then(|mut map| map.remove(id))
            .map(|(_, tx)| tx)
            .ok_or_else(|| CoreError::NotFound(format!("captcha {id} not found")))?;
        let _ = tx.send(answer);
        local.emit(CoreEvent::CaptchaChanged);
        Ok(())
    }

    #[must_use]
    pub fn spawn_clipboard_monitor(&self) -> tokio::task::JoinHandle<()> {
        let clipboard_rx = match &self.inner {
            Inner::Local(local) => local.clipboard.subscribe(),
            Inner::Remote(remote) => remote.clipboard_rx(),
        };
        let (tx, mut rx) = mpsc::channel(16);
        let watcher = spawn_clipboard_watcher(CLIPBOARD_POLL, clipboard_rx, tx);
        let client = self.clone();
        tokio::spawn(async move {
            while let Some(text) = rx.recv().await {
                let _ = client.clipboard_links.send(text.clone());
                if let Err(err) = client.add_links(&text).await {
                    tracing::warn!(%err, "clipboard links could not be staged");
                }
            }
            watcher.abort();
        })
    }

    #[must_use]
    pub fn spawn_folder_watch(&self, default_dir: PathBuf) -> tokio::task::JoinHandle<()> {
        let Inner::Local(local) = &self.inner else {
            return tokio::spawn(async {});
        };
        spawn_folder_watch_task(self.clone(), default_dir, local.folder_watch.subscribe())
    }

    #[must_use]
    pub fn spawn_scheduler(&self) -> tokio::task::JoinHandle<()> {
        let Inner::Local(_) = &self.inner else {
            return tokio::spawn(async {});
        };
        crate::scheduler::spawn(self.clone())
    }

    pub fn spawn_keep_awake(&self) {
        if let Inner::Local(local) = &self.inner {
            local.start_keep_awake();
        }
    }

    #[must_use]
    pub fn keeping_awake(&self) -> bool {
        match &self.inner {
            Inner::Local(local) => local.keeping_awake.load(Ordering::Relaxed),
            Inner::Remote(_) => false,
        }
    }

    pub fn set_shutdown_when_done(&self, armed: bool) {
        match &self.inner {
            Inner::Remote(_) => {}
            Inner::Local(local) => local.shutdown_when_done.store(armed, Ordering::Relaxed),
        }
    }

    #[must_use]
    pub fn shutdown_when_done(&self) -> bool {
        match &self.inner {
            Inner::Local(local) => local.shutdown_when_done.load(Ordering::Relaxed),
            Inner::Remote(_) => false,
        }
    }

    pub fn set_shutdown_action(&self, action: Arc<dyn Fn() + Send + Sync>) {
        if let Inner::Local(local) = &self.inner {
            *local
                .shutdown_action
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner) = action;
        }
    }

    pub fn set_plugin_channel(&self, channel: PluginChannel) {
        if let Inner::Local(local) = &self.inner {
            *local
                .plugin_channel
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner) = channel;
        }
    }

    pub async fn update_plugins(&self) -> Result<UpdateReport, CoreError> {
        let core = match &self.inner {
            Inner::Remote(remote) => return remote.update_plugins().await,
            Inner::Local(local) => local,
        };
        let _running = core.plugin_update_lock.lock().await;
        let host = core
            .plugins
            .as_ref()
            .ok_or_else(|| CoreError::InvalidInput("no plugin host is configured".to_owned()))?;
        let channel = core
            .plugin_channel
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone();
        let report =
            crate::updater::update_plugins(core.engine.client(), &channel, host.dir()).await?;
        host.reload().await;
        Ok(report)
    }

    #[must_use]
    pub fn spawn_plugin_updater(&self) -> tokio::task::JoinHandle<()> {
        let Inner::Local(local) = &self.inner else {
            return tokio::spawn(async {});
        };
        let mut auto = local.plugin_auto.subscribe();
        let client = self.clone();
        tokio::spawn(async move {
            let mut tick = tokio::time::interval(PLUGIN_UPDATE_INTERVAL);
            tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            loop {
                tokio::select! {
                    _ = tick.tick() => {}
                    changed = auto.changed() => if changed.is_err() { return },
                }
                if !*auto.borrow_and_update() {
                    continue;
                }
                match client.update_plugins().await {
                    Ok(report) => tracing::info!(?report, "plugins updated"),
                    Err(err) => tracing::warn!(%err, "plugin update failed"),
                }
            }
        })
    }

    pub async fn shutdown(&self) {
        let local = match &self.inner {
            Inner::Remote(remote) => {
                remote.shutdown();
                return;
            }
            Inner::Local(local) => local,
        };
        self.pause_all().await;
        for _ in 0..200 {
            if local.state.lock().await.active.is_empty() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }
}

struct PendingCaptchaGuard {
    core: Weak<LocalCore>,
    id: String,
}

impl Drop for PendingCaptchaGuard {
    fn drop(&mut self) {
        if let Some(core) = self.core.upgrade() {
            let removed = core
                .captchas
                .lock()
                .ok()
                .and_then(|mut map| map.remove(&self.id))
                .is_some();
            if removed {
                core.emit(CoreEvent::CaptchaChanged);
            }
        }
    }
}

async fn solve_via_broker(
    weak: Weak<LocalCore>,
    plugin: String,
    challenge: CaptchaChallenge,
) -> Result<String, String> {
    let (rx, secs, _guard) = {
        let Some(core) = weak.upgrade() else {
            return Err("core shut down".to_owned());
        };
        let secs = core.config.read().await.captcha_timeout_secs;
        if let Some(answer) = solve_with_account(&core, &challenge, secs).await {
            return Ok(answer);
        }
        let (tx, rx) = oneshot::channel();
        let id = new_id();
        let request = CaptchaRequest {
            id: id.clone(),
            plugin,
            challenge,
            created_at: now(),
        };
        if let Ok(mut map) = core.captchas.lock() {
            map.insert(id.clone(), (request, tx));
        } else {
            return Err("captcha queue unavailable".to_owned());
        }
        core.emit(CoreEvent::CaptchaChanged);
        let guard = PendingCaptchaGuard { core: weak, id };
        (rx, secs, guard)
    };
    match tokio::time::timeout(Duration::from_secs(secs), rx).await {
        Ok(Ok(Some(answer))) => Ok(answer),
        Ok(Ok(None)) => Err("captcha skipped".to_owned()),
        Ok(Err(_)) => Err("captcha cancelled".to_owned()),
        Err(_) => Err("captcha expired".to_owned()),
    }
}

async fn solve_with_account(
    core: &Arc<LocalCore>,
    challenge: &CaptchaChallenge,
    secs: u64,
) -> Option<String> {
    let account = core
        .store
        .lock()
        .await
        .list_accounts()
        .await
        .ok()?
        .into_iter()
        .find(|account| {
            account.enabled
                && account.status == AccountStatus::Valid
                && solvers::service(&account.hoster).is_some()
        })?;
    let service = solvers::service(&account.hoster)?;
    let creds = core
        .store
        .lock()
        .await
        .account_credentials(&account.id)
        .await
        .ok()??;
    let deadline = Instant::now().checked_add(Duration::from_secs(secs))?;
    let base = solvers::base_url(&service, &creds.username);
    let creds = solvers::Credentials {
        username: &creds.username,
        password: &creds.password,
    };
    let outcome = solvers::solve(
        solvers::client(),
        &service,
        &base,
        creds,
        challenge,
        deadline,
    )
    .await;
    match outcome {
        Ok(answer) => Some(answer),
        Err(err) => {
            tracing::warn!(
                service = service.id,
                kind = err.kind(),
                "solver failed, asking the user"
            );
            if matches!(
                err,
                solvers::SolverError::InvalidKey | solvers::SolverError::NoBalance
            ) {
                let status = if err == solvers::SolverError::InvalidKey {
                    AccountStatus::Invalid
                } else {
                    AccountStatus::QuotaExhausted
                };
                core.mark_account_error(&account, status, &err.to_string())
                    .await;
            }
            None
        }
    }
}

async fn recover(store: &QueueStore) -> Result<Vec<String>, StorageError> {
    let mut urls = Vec::new();
    for package in store.list_packages().await? {
        for item in store.list_items_by_package(&package.id).await? {
            let reset = match item.status {
                DownloadStatus::Running => Some(DownloadStatus::Queued),
                DownloadStatus::Extracting => Some(DownloadStatus::Completed),
                _ => None,
            };
            if let Some(status) = reset {
                store
                    .update_item_status(&item.id, status, item.last_error.as_deref(), now())
                    .await?;
            }
            urls.push(item.url);
        }
    }
    urls.extend(
        store
            .list_staged_links()
            .await?
            .into_iter()
            .map(|r| r.link.url),
    );
    Ok(urls)
}

fn spawn_queue_loop(core: Weak<LocalCore>, wake: Arc<Notify>) {
    tokio::spawn(async move {
        loop {
            wake.notified().await;
            let Some(core) = core.upgrade() else { break };
            if let Err(err) = core.schedule().await {
                tracing::warn!(%err, "download scheduling failed");
            }
        }
    });
}

fn spawn_stats(core: Weak<LocalCore>) {
    tokio::spawn(async move {
        let mut was_active = false;
        loop {
            tokio::time::sleep(STATS_INTERVAL).await;
            let Some(core) = core.upgrade() else { break };
            let (speed, active) = core.live.lock().map_or((0, 0), |live| {
                (
                    live.values().map(|p| p.speed_bytes_per_sec).sum(),
                    live.len(),
                )
            });
            if active > 0 || was_active {
                core.emit(CoreEvent::Stats { speed, active });
            }
            was_active = active > 0;
        }
    });
}

impl LocalCore {
    fn emit(&self, event: CoreEvent) {
        let _ = self.events.send(event);
    }

    fn crawler_status(&self) -> CrawlerStatus {
        self.crawl
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .snapshot()
    }

    fn cancel_crawl(&self) {
        let next_gen = {
            let mut state = self
                .crawl
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            state.cancel_gen = state.cancel_gen.wrapping_add(1);
            state.cancel_gen
        };
        let _ = self.crawl_cancel.send(next_gen);
    }

    fn update_crawl_progress(&self, progress: CrawlProgress) {
        let snap = {
            let mut state = self
                .crawl
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            if !state.active {
                return;
            }
            if state.phase == Some(progress.phase)
                && state.done == progress.done
                && state.total == progress.total
            {
                return;
            }
            state.phase = Some(progress.phase);
            state.done = progress.done;
            state.total = progress.total;
            state.snapshot()
        };
        self.emit(CoreEvent::CrawlerStatus(snap));
    }

    async fn acquire_crawl(
        self: &Arc<Self>,
        initial_phase: CrawlPhase,
    ) -> Option<(
        tokio::sync::MutexGuard<'_, LinkGrabberService>,
        CrawlActiveGuard,
        u64,
    )> {
        let (my_gen, queued_snap) = {
            let mut state = self
                .crawl
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            let my_gen = state.cancel_gen;
            state.queued += 1;
            (my_gen, state.snapshot())
        };
        self.emit(CoreEvent::CrawlerStatus(queued_snap));
        let mut queue_guard = CrawlQueueGuard {
            core: Arc::clone(self),
            pending: true,
        };
        let mut cancel_rx = self.crawl_cancel.subscribe();
        let grabber = tokio::select! {
            biased;
            _ = cancel_rx.wait_for(|&g| g > my_gen) => return None,
            guard = self.grabber.lock() => guard,
        };
        let (cancelled, snap) = {
            let mut state = self
                .crawl
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            queue_guard.pending = false;
            state.queued = state.queued.saturating_sub(1);
            if state.cancel_gen > my_gen {
                (true, state.snapshot())
            } else {
                state.active = true;
                state.phase = Some(initial_phase);
                state.done = 0;
                state.total = 0;
                (false, state.snapshot())
            }
        };
        self.emit(CoreEvent::CrawlerStatus(snap));
        if cancelled {
            return None;
        }
        Some((
            grabber,
            CrawlActiveGuard {
                core: Arc::clone(self),
            },
            my_gen,
        ))
    }

    fn start_keep_awake(&self) {
        let on = power::keep_awake(
            self.keep_awake_setting.load(Ordering::Relaxed),
            self.downloading.load(Ordering::Relaxed),
        );
        self.keeping_awake.store(on, Ordering::Relaxed);
        *self
            .power
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(power::spawn(on));
    }

    fn refresh_keep_awake(&self, downloading: bool) {
        self.downloading.store(downloading, Ordering::Relaxed);
        let on = power::keep_awake(self.keep_awake_setting.load(Ordering::Relaxed), downloading);
        self.keeping_awake.store(on, Ordering::Relaxed);
        if let Ok(power) = self.power.lock()
            && let Some(power) = power.as_ref()
        {
            power.set(on);
        }
    }

    fn shutdown_action(&self) -> Arc<ShutdownAction> {
        Arc::clone(
            &self
                .shutdown_action
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner),
        )
    }

    async fn queued_items(&self) -> Result<usize, StorageError> {
        let store = self.store.lock().await;
        let mut queued = 0_usize;
        for package in store.list_packages().await? {
            for item in store.list_items_by_package(&package.id).await? {
                if item.enabled && item.status == DownloadStatus::Queued {
                    queued += 1;
                }
            }
        }
        Ok(queued)
    }

    async fn maybe_shutdown(&self) {
        if !self.shutdown_when_done.load(Ordering::Relaxed) {
            return;
        }
        let active = self.state.lock().await.active.len();
        let queued = match self.queued_items().await {
            Ok(queued) => queued,
            Err(err) => {
                tracing::warn!(%err, "could not check the queue before shutting down");
                return;
            }
        };
        if !power::queue_finished(active, queued) {
            return;
        }
        if self.shutdown_when_done.swap(false, Ordering::Relaxed) {
            let action = self.shutdown_action();
            action();
        }
    }

    fn cancel(&self, state: &mut State, item_id: &str) {
        if let Some(item) = state.active.remove(item_id) {
            item.control.send_replace(DownloadControl::Cancel);
        }
        if let Ok(mut live) = self.live.lock() {
            live.remove(item_id);
        }
        self.refresh_keep_awake(!state.active.is_empty());
    }

    fn forget_urls(&self, urls: &[String]) {
        if !urls.is_empty() {
            let mut seen = self
                .seen_urls
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            for url in urls {
                seen.remove(url);
            }
        }
    }

    async fn remove_items(&self, ids: &[String], delete_files: bool) -> Result<(), CoreError> {
        if ids.is_empty() {
            return Ok(());
        }
        let (urls, doomed) = {
            let mut state = self.state.lock().await;
            let store = self.store.lock().await;
            let mut urls = Vec::with_capacity(ids.len());
            let mut packages: Vec<String> = Vec::new();
            let records = if delete_files {
                store.list_packages().await?
            } else {
                Vec::new()
            };
            let mut doomed = Vec::new();
            for id in ids {
                let Some(item) = store.get_item(id).await? else {
                    continue;
                };
                self.cancel(&mut state, id);
                if let Some(package) = records.iter().find(|p| p.id == item.package_id) {
                    doomed.push((
                        PathBuf::from(item.effective_folder(package)),
                        item.filename.clone(),
                        item.status == DownloadStatus::Completed,
                    ));
                }
                store.delete_item(id).await?;
                if !packages.contains(&item.package_id) {
                    packages.push(item.package_id);
                }
                urls.push(item.url);
            }
            for package_id in packages {
                if store.list_items_by_package(&package_id).await?.is_empty() {
                    store.delete_package(&package_id).await?;
                }
            }
            (urls, doomed)
        };
        self.forget_urls(&urls);
        self.emit(CoreEvent::DownloadsChanged);
        if doomed.is_empty() {
            return Ok(());
        }
        let default_dir = PathBuf::from(&self.config.read().await.default_download_dir);
        delete_download_files(&doomed, &default_dir).await
    }

    async fn set_status(
        &self,
        item_id: &str,
        status: DownloadStatus,
        error: Option<&str>,
    ) -> Result<(), StorageError> {
        self.store
            .lock()
            .await
            .update_item_status(item_id, status, error, now())
            .await?;
        self.emit(CoreEvent::ItemState {
            item_id: item_id.to_owned(),
            status,
            error: error.map(str::to_owned),
        });
        Ok(())
    }

    async fn stage_discovered(
        &self,
        packages: Vec<GrabbedPackage>,
        effective_dir: &str,
        options: SpecialPackageOptions,
        url_to_id: &mut HashMap<String, String>,
        placements: &mut HashMap<String, (String, String)>,
    ) -> Result<(), CoreError> {
        let mut report = IngestReport {
            packages,
            ..IngestReport::default()
        };
        let store = self.store.lock().await;
        let existing = store.list_staged_links().await?;
        let promoted = reconcile_staged_packages(existing, &mut report, effective_dir, options);
        for record in &promoted {
            store.upsert_staged_link(record).await?;
            placements.insert(
                record.link.url.clone(),
                (record.package_name.clone(), record.download_folder.clone()),
            );
        }
        for package in &report.packages {
            for link in &package.links {
                let id = new_id();
                store
                    .upsert_staged_link(&StagedLinkRecord {
                        id: id.clone(),
                        package_name: package.name.clone(),
                        download_folder: package.download_folder.clone(),
                        link: link.clone(),
                        created_at: now(),
                    })
                    .await?;
                url_to_id.insert(link.url.clone(), id);
                placements.insert(
                    link.url.clone(),
                    (package.name.clone(), package.download_folder.clone()),
                );
            }
        }
        Ok(())
    }

    async fn update_staged_checked(
        &self,
        id: &str,
        checked: GrabbedLink,
        plain_dir: &str,
        options: SpecialPackageOptions,
        placements: &mut HashMap<String, (String, String)>,
    ) -> Result<(), CoreError> {
        let store = self.store.lock().await;
        let Some(mut record) = store.get_staged_link(id).await? else {
            return Ok(());
        };
        record.link.availability = checked.availability;
        record.link.file_size = checked.file_size.or(record.link.file_size);
        record.link.filename = checked.filename;
        record.link.file_type = checked.file_type;
        if options.offline_enabled
            && matches!(record.link.availability, Availability::Offline { .. })
            && !record.link.ignore_special_packages
        {
            if is_special_package_name(&record.package_name) {
                OFFLINE_PACKAGE_NAME.clone_into(&mut record.package_name);
                plain_dir.clone_into(&mut record.download_folder);
            } else {
                let peers: Vec<StagedLinkRecord> = store
                    .list_staged_links()
                    .await?
                    .into_iter()
                    .filter(|r| r.id != record.id && r.package_name == record.package_name)
                    .collect();
                let non_offline = peers
                    .iter()
                    .filter(|r| !matches!(r.link.availability, Availability::Offline { .. }))
                    .count();
                if options.various_active()
                    && non_offline <= options.various_limit
                    && peers.iter().all(|r| !r.link.ignore_special_packages)
                {
                    OFFLINE_PACKAGE_NAME.clone_into(&mut record.package_name);
                    plain_dir.clone_into(&mut record.download_folder);
                    for mut peer in peers {
                        if matches!(peer.link.availability, Availability::Offline { .. }) {
                            OFFLINE_PACKAGE_NAME.clone_into(&mut peer.package_name);
                        } else {
                            VARIOUS_PACKAGE_NAME.clone_into(&mut peer.package_name);
                        }
                        plain_dir.clone_into(&mut peer.download_folder);
                        store.upsert_staged_link(&peer).await?;
                        placements.insert(
                            peer.link.url.clone(),
                            (peer.package_name, peer.download_folder),
                        );
                    }
                }
            }
        }
        store.upsert_staged_link(&record).await?;
        placements.insert(
            record.link.url,
            (record.package_name, record.download_folder),
        );
        Ok(())
    }

    async fn delete_staged_by_id(&self, id: &str) -> Result<(), CoreError> {
        self.store
            .lock()
            .await
            .delete_staged_links(&[id.to_owned()])
            .await?;
        Ok(())
    }

    async fn confirm(&self, names: &[String]) -> Result<Vec<String>, CoreError> {
        self.confirm_matching(|record| names.contains(&record.package_name))
            .await
    }

    async fn confirm_links(&self, link_ids: &[String]) -> Result<Vec<String>, CoreError> {
        self.confirm_matching(|record| link_ids.contains(&record.id))
            .await
    }

    async fn confirm_matching(
        &self,
        matches: impl Fn(&StagedLinkRecord) -> bool,
    ) -> Result<Vec<String>, CoreError> {
        let expanded_grabber = self.config.read().await.expanded_grabber_packages.clone();
        let store = self.store.lock().await;
        let mut groups: Vec<((String, String), Vec<StagedLinkRecord>)> = Vec::new();
        for record in store.list_staged_links().await? {
            if !matches(&record) {
                continue;
            }
            let key = (record.package_name.clone(), record.download_folder.clone());
            match groups.iter_mut().find(|(k, _)| *k == key) {
                Some((_, records)) => records.push(record),
                None => groups.push((key, vec![record])),
            }
        }
        let base_order = i64::try_from(store.list_packages().await?.len()).unwrap_or(i64::MAX);
        let mut ids = Vec::new();
        let mut carried = Vec::new();
        for (offset, ((name, folder), records)) in (0_i64..).zip(groups) {
            let mut passwords: Vec<String> = Vec::new();
            for pw in records.iter().flat_map(|r| &r.link.passwords) {
                if !passwords.contains(pw) {
                    passwords.push(pw.clone());
                }
            }
            let resolved_folder =
                crate::linkgrabber::rules::resolve_download_folder(&folder, &name);
            let package_id = new_id();
            if expanded_grabber.contains(&name) {
                carried.push(package_id.clone());
            }
            store
                .upsert_package(&DownloadPackageRecord {
                    id: package_id.clone(),
                    name,
                    download_folder: resolved_folder,
                    comment: None,
                    created_at: now(),
                    sort_order: base_order.saturating_add(offset),
                    passwords,
                })
                .await?;
            for record in &records {
                store.upsert_item(&queued_item(&package_id, record)).await?;
            }
            let staged: Vec<String> = records.into_iter().map(|r| r.id).collect();
            store.delete_staged_links(&staged).await?;
            ids.push(package_id);
        }
        if !carried.is_empty() {
            let mut cfg = self.config.write().await;
            for id in carried {
                if !cfg.expanded_download_packages.contains(&id) {
                    cfg.expanded_download_packages.push(id);
                }
            }
            store.save_config(&cfg, now()).await?;
        }
        drop(store);
        self.emit(CoreEvent::LinkGrabberChanged);
        self.emit(CoreEvent::DownloadsChanged);
        self.wake.notify_one();
        Ok(ids)
    }

    async fn retarget_staged_folders(
        &self,
        old_effective: &str,
        new_effective: &str,
        old_plain: &str,
        new_plain: &str,
    ) -> Result<(), CoreError> {
        let store = self.store.lock().await;
        for mut record in store.list_staged_links().await? {
            let (old, new) = if is_special_package_name(&record.package_name) {
                (old_plain, new_plain)
            } else {
                (old_effective, new_effective)
            };
            if old == new || record.download_folder != old {
                continue;
            }
            new.clone_into(&mut record.download_folder);
            if record.link.download_folder.as_deref() == Some(old) {
                record.link.download_folder = Some(new.to_owned());
            }
            store.upsert_staged_link(&record).await?;
        }
        drop(store);
        self.emit(CoreEvent::LinkGrabberChanged);
        Ok(())
    }

    async fn update_staged_properties(
        &self,
        package_name: &str,
        link_id: Option<&str>,
        update: PropertiesUpdate,
    ) -> Result<(), CoreError> {
        let clean = validate_properties(&update)?;
        let store = self.store.lock().await;
        let mut records: Vec<StagedLinkRecord> = store
            .list_staged_links()
            .await?
            .into_iter()
            .filter(|r| r.package_name == package_name)
            .collect();
        if records.is_empty() {
            return Err(CoreError::NotFound(format!(
                "staged package '{package_name}' not found"
            )));
        }
        if let Some(id) = link_id
            && !records.iter().any(|r| r.id == id)
        {
            return Err(CoreError::NotFound(format!("staged link '{id}' not found")));
        }
        for record in &mut records {
            record.package_name.clone_from(&clean.package_name);
            record.link.desired_package = Some(clean.package_name.clone());
            if link_id.is_none_or(|id| id == record.id) {
                record.download_folder.clone_from(&clean.download_folder);
                record.link.download_folder = Some(clean.download_folder.clone());
            }
            record.link.passwords.clone_from(&clean.passwords);
            if link_id.is_none() {
                record.link.auto_extract = clean.auto_extract;
            } else if link_id == Some(record.id.as_str()) {
                record.link.auto_extract = clean.auto_extract;
                if let Some(ref fname) = clean.filename {
                    record.link.filename.clone_from(fname);
                    record.link.file_type =
                        crate::linkgrabber::naming::ParsedFilename::parse(fname).file_type();
                }
            }
            store.upsert_staged_link(record).await?;
        }
        drop(store);
        self.emit(CoreEvent::LinkGrabberChanged);
        Ok(())
    }

    async fn update_download_properties(
        &self,
        package_id: &str,
        item_id: Option<&str>,
        update: PropertiesUpdate,
    ) -> Result<(), CoreError> {
        let clean = validate_properties(&update)?;
        let policy = self.config.read().await.collision_policy;
        let resolved_folder = crate::linkgrabber::rules::resolve_download_folder(
            &clean.download_folder,
            &clean.package_name,
        );
        let jobs = {
            let state = self.state.lock().await;
            let store = self.store.lock().await;
            let Some(package) = store
                .list_packages()
                .await?
                .into_iter()
                .find(|p| p.id == package_id)
            else {
                return Err(CoreError::NotFound(format!(
                    "package '{package_id}' not found"
                )));
            };
            let items = store.list_items_by_package(package_id).await?;
            if let Some(id) = item_id
                && !items.iter().any(|i| i.id == id)
            {
                return Err(CoreError::NotFound(format!("item '{id}' not found")));
            }
            let is_active = |item: &DownloadItemRecord| {
                state.active.contains_key(&item.id)
                    || matches!(
                        item.status,
                        DownloadStatus::Running | DownloadStatus::Extracting
                    )
            };
            if let Some(id) = item_id
                && let Some(ref fname) = clean.filename
                && items
                    .iter()
                    .any(|i| i.id == id && &i.filename != fname && is_active(i))
            {
                return Err(CoreError::InvalidInput(
                    "cannot rename an active download".to_owned(),
                ));
            }
            collect_move_jobs(
                &package,
                &items,
                item_id,
                &resolved_folder,
                clean.filename.as_deref(),
                is_active,
            )
        };
        let renamed = relocate_jobs(jobs, policy).await?;
        {
            let store = self.store.lock().await;
            let Some(mut package) = store
                .list_packages()
                .await?
                .into_iter()
                .find(|p| p.id == package_id)
            else {
                return Err(CoreError::NotFound(format!(
                    "package '{package_id}' not found"
                )));
            };
            let mut items = store.list_items_by_package(package_id).await?;
            package.name = clean.package_name;
            if item_id.is_none() {
                package.download_folder.clone_from(&resolved_folder);
            }
            package.passwords = clean.passwords;
            store.upsert_package(&package).await?;
            let ts = now();
            for item in &mut items {
                if item_id.is_none() {
                    item.download_folder = None;
                    item.auto_extract = clean.auto_extract;
                    if let Some(name) = renamed.get(&item.id) {
                        item.filename.clone_from(name);
                    }
                    item.updated_at = ts;
                    store.upsert_item(item).await?;
                } else if item_id == Some(item.id.as_str()) {
                    item.download_folder = (resolved_folder != package.download_folder)
                        .then(|| resolved_folder.clone());
                    item.auto_extract = clean.auto_extract;
                    if let Some(name) = renamed.get(&item.id) {
                        item.filename.clone_from(name);
                    } else if let Some(ref fname) = clean.filename {
                        item.filename.clone_from(fname);
                    }
                    item.updated_at = ts;
                    store.upsert_item(item).await?;
                }
            }
        }
        self.emit(CoreEvent::DownloadsChanged);
        Ok(())
    }

    async fn requeue(
        &self,
        package_id: Option<&str>,
        from: &[DownloadStatus],
    ) -> Result<(), CoreError> {
        self.state.lock().await.running = true;
        let packages = self.store.lock().await.list_packages().await?;
        for package in packages
            .iter()
            .filter(|p| package_id.is_none_or(|id| p.id == id))
        {
            let items = self
                .store
                .lock()
                .await
                .list_items_by_package(&package.id)
                .await?;
            for item in items.iter().filter(|i| from.contains(&i.status)) {
                self.set_status(&item.id, DownloadStatus::Queued, None)
                    .await?;
            }
        }
        self.wake.notify_one();
        Ok(())
    }

    async fn schedule(self: &Arc<Self>) -> Result<(), StorageError> {
        let mut state = self.state.lock().await;
        let config = self.config.read().await.clone();
        let max = config.max_concurrent_downloads.max(1);
        if !state.running || state.active.len() >= max {
            return Ok(());
        }
        let store = self.store.lock().await;
        for package in store.list_packages().await? {
            for item in store.list_items_by_package(&package.id).await? {
                if state.active.len() >= max {
                    return Ok(());
                }
                if item.status != DownloadStatus::Queued
                    || !item.enabled
                    || state.active.contains_key(&item.id)
                {
                    continue;
                }
                let active_hosts: Vec<&str> = state
                    .active
                    .values()
                    .map(|active| active.host.as_str())
                    .collect();
                if parallel_limit_reached(&config.hoster_rules, &item.host, &active_hosts) {
                    continue;
                }
                let (control, rx) = watch::channel(DownloadControl::Run);
                state.active.insert(
                    item.id.clone(),
                    ActiveItem {
                        control,
                        host: item.host.clone(),
                    },
                );
                let folder = item.effective_folder(&package).to_owned();
                tokio::spawn(Arc::clone(self).run_item(item, folder, rx));
                self.refresh_keep_awake(true);
            }
        }
        Ok(())
    }

    async fn run_item(
        self: Arc<Self>,
        item: DownloadItemRecord,
        folder: String,
        control: watch::Receiver<DownloadControl>,
    ) {
        let id = item.id.clone();
        if let Err(err) = self.set_status(&id, DownloadStatus::Running, None).await {
            tracing::warn!(%err, "could not mark item running");
        }
        let started_folder = folder.clone();
        let finish = self.transfer(&item, folder, control).await;
        if let Ok(mut live) = self.live.lock() {
            live.remove(&id);
        }
        let (removed, downloading) = {
            let mut state = self.state.lock().await;
            let removed = state.active.remove(&id).is_some();
            (removed, !state.active.is_empty())
        };
        self.refresh_keep_awake(downloading);
        if !removed {
            return;
        }
        let ended = !matches!(
            finish,
            Finish::Paused | Finish::Cancelled | Finish::Done(DownloadOutcome::Paused { .. })
        );
        let finished = match self.record_finish(item, &started_folder, finish).await {
            Ok(finished) => finished,
            Err(err) => {
                tracing::warn!(%err, item = %id, "could not record download result");
                None
            }
        };
        self.wake.notify_one();
        if let Some(package_id) = finished {
            self.maybe_extract(&package_id).await;
        }
        if ended {
            self.maybe_shutdown().await;
        }
    }

    async fn record_finish(
        &self,
        mut item: DownloadItemRecord,
        started_folder: &str,
        finish: Finish,
    ) -> Result<Option<String>, StorageError> {
        let (latest_item, target_folder) = self.latest_target_folder(&item, started_folder).await?;
        if let Some(latest) = latest_item {
            item.download_folder = latest.download_folder;
            item.auto_extract = latest.auto_extract;
            item.priority = latest.priority;
            item.enabled = latest.enabled;
        }
        let (mut path, status, size) = match finish {
            Finish::Done(DownloadOutcome::Completed {
                final_path,
                total_bytes,
                ..
            }) => (final_path, DownloadStatus::Completed, Some(total_bytes)),
            Finish::Done(DownloadOutcome::Skipped { existing_path }) => {
                (existing_path, DownloadStatus::Skipped, item.final_size)
            }
            Finish::Done(DownloadOutcome::Paused { snapshot, .. }) => {
                self.store
                    .lock()
                    .await
                    .save_byte_map(&item.id, &snapshot, now())
                    .await?;
                self.set_status(&item.id, DownloadStatus::Paused, None)
                    .await?;
                self.relocate_paused_item(&item, started_folder, &target_folder)
                    .await?;
                return Ok(None);
            }
            Finish::Paused => {
                self.set_status(&item.id, DownloadStatus::Paused, None)
                    .await?;
                self.relocate_paused_item(&item, started_folder, &target_folder)
                    .await?;
                return Ok(None);
            }
            Finish::Cancelled => return Ok(None),
            Finish::Failed(error) => {
                self.set_status(&item.id, DownloadStatus::Failed, Some(&error))
                    .await?;
                return Ok(None);
            }
        };
        let relocated = self
            .relocate_finished_item(&mut item, &mut path, started_folder, &target_folder)
            .await;
        if let Some(name) = path.file_name() {
            item.filename = name.to_string_lossy().into_owned();
        }
        item.status = status;
        item.final_size = size;
        item.byte_map = None;
        item.last_error = None;
        item.updated_at = now();
        self.store.lock().await.upsert_item(&item).await?;
        self.emit(CoreEvent::ItemState {
            item_id: item.id.clone(),
            status,
            error: None,
        });
        if relocated {
            self.emit(CoreEvent::DownloadsChanged);
        }
        Ok(Some(item.package_id))
    }

    async fn latest_target_folder(
        &self,
        item: &DownloadItemRecord,
        started_folder: &str,
    ) -> Result<(Option<DownloadItemRecord>, String), StorageError> {
        let store = self.store.lock().await;
        let latest_item = store.get_item(&item.id).await?;
        let pkg = store
            .list_packages()
            .await?
            .into_iter()
            .find(|p| p.id == item.package_id);
        let target = match (&latest_item, &pkg) {
            (Some(li), Some(p)) => li.effective_folder(p).to_owned(),
            (None, Some(p)) => item.effective_folder(p).to_owned(),
            _ => started_folder.to_owned(),
        };
        Ok((latest_item, target))
    }

    async fn relocate_finished_item(
        &self,
        item: &mut DownloadItemRecord,
        path: &mut PathBuf,
        started_folder: &str,
        target_folder: &str,
    ) -> bool {
        if target_folder == started_folder {
            return false;
        }
        let policy = self.config.read().await.collision_policy;
        let file_name = path.file_name().map_or_else(
            || item.filename.clone(),
            |n| n.to_string_lossy().into_owned(),
        );
        let src = path.clone();
        let dst_dir = PathBuf::from(target_folder);
        match tokio::task::spawn_blocking(move || relocate_file(&src, &dst_dir, &file_name, policy))
            .await
        {
            Ok(Ok(RelocateOutcome::Moved(moved))) => {
                *path = moved;
                true
            }
            Ok(Ok(RelocateOutcome::SkippedMissing | RelocateOutcome::SkippedExisting)) => false,
            Ok(Err(err)) => {
                tracing::warn!(%err, item = %item.id, "could not relocate completed download");
                item.download_folder = Some(started_folder.to_owned());
                true
            }
            Err(err) => {
                tracing::warn!(%err, item = %item.id, "relocation task failed");
                item.download_folder = Some(started_folder.to_owned());
                true
            }
        }
    }

    async fn relocate_paused_item(
        &self,
        item: &DownloadItemRecord,
        started_folder: &str,
        target_folder: &str,
    ) -> Result<(), StorageError> {
        if target_folder == started_folder {
            return Ok(());
        }
        let policy = self.config.read().await.collision_policy;
        let old_dir = PathBuf::from(started_folder);
        let new_dir = PathBuf::from(target_folder);
        let filename = item.filename.clone();
        match tokio::task::spawn_blocking(move || {
            relocate_part_file(&old_dir, &new_dir, &filename, &filename, policy)
        })
        .await
        {
            Ok(Ok(RelocateOutcome::Moved(new_final))) => {
                if let Some(name) = new_final.file_name() {
                    let name = name.to_string_lossy().into_owned();
                    if name != item.filename {
                        let store = self.store.lock().await;
                        if let Some(mut fresh) = store.get_item(&item.id).await? {
                            fresh.filename = name;
                            fresh.updated_at = now();
                            store.upsert_item(&fresh).await?;
                        }
                    }
                }
                self.emit(CoreEvent::DownloadsChanged);
            }
            Ok(Ok(RelocateOutcome::SkippedMissing | RelocateOutcome::SkippedExisting)) => {}
            Ok(Err(err)) => {
                tracing::warn!(%err, item = %item.id, "could not relocate paused download");
                self.revert_item_folder(&item.id, started_folder).await?;
            }
            Err(err) => {
                tracing::warn!(%err, item = %item.id, "paused relocation task failed");
                self.revert_item_folder(&item.id, started_folder).await?;
            }
        }
        Ok(())
    }

    async fn revert_item_folder(&self, item_id: &str, folder: &str) -> Result<(), StorageError> {
        let store = self.store.lock().await;
        if let Some(mut fresh) = store.get_item(item_id).await? {
            fresh.download_folder = Some(folder.to_owned());
            fresh.updated_at = now();
            store.upsert_item(&fresh).await?;
        }
        drop(store);
        self.emit(CoreEvent::DownloadsChanged);
        Ok(())
    }

    async fn transfer(
        self: &Arc<Self>,
        item: &DownloadItemRecord,
        folder: String,
        control: watch::Receiver<DownloadControl>,
    ) -> Finish {
        let mut wait_control = control.clone();
        let (url, filename, headers, raw_cipher, hls) = tokio::select! {
            resolved = self.resolve(item) => match resolved {
                Ok(resolved) => resolved,
                Err(error) => return Finish::Failed(error),
            },
            changed = wait_control.wait_for(|c| *c != DownloadControl::Run) => {
                return match changed.map(|c| *c) {
                    Ok(DownloadControl::Pause) => Finish::Paused,
                    _ => Finish::Cancelled,
                };
            }
        };
        let cipher = match raw_cipher.as_ref().map(parse_content_cipher).transpose() {
            Ok(c) => c,
            Err(error) => return Finish::Failed(error.to_owned()),
        };
        let config = self.config.read().await.clone();
        let mut request = DownloadRequest::new(url, folder);
        request.filename = filename
            .or_else(|| (item.filename != FALLBACK_FILENAME).then(|| item.filename.clone()));
        request.max_chunks = rule_for(&config.hoster_rules, &item.host)
            .and_then(|rule| rule.max_chunks)
            .unwrap_or(config.max_chunks_per_download)
            .max(1);
        request.collision_policy = config.collision_policy;
        request.checksum.clone_from(&item.checksum_spec);
        request.resume_snapshot.clone_from(&item.byte_map);
        request.headers = headers;
        request.cipher = cipher;

        let (progress_tx, mut progress_rx) = watch::channel(DownloadProgress {
            downloaded_bytes: 0,
            total_bytes: item.final_size,
            speed_bytes_per_sec: 0,
            active_chunks: 0,
            checkpoint: None,
        });
        let core = Arc::clone(self);
        let item_id = item.id.clone();
        let forward = tokio::spawn(async move {
            let mut last_saved: Option<ByteRangeSnapshot> = None;
            while progress_rx.changed().await.is_ok() {
                let p = progress_rx.borrow_and_update().clone();
                if let Some(snap) = p.checkpoint.as_ref()
                    && last_saved.as_ref() != Some(snap)
                {
                    match core
                        .store
                        .lock()
                        .await
                        .save_byte_map(&item_id, snap, now())
                        .await
                    {
                        Ok(()) => last_saved = Some(snap.clone()),
                        Err(err) => {
                            tracing::warn!(%err, item = %item_id, "could not save resume checkpoint");
                        }
                    }
                }
                core.emit(CoreEvent::ItemProgress {
                    item_id: item_id.clone(),
                    done: p.downloaded_bytes,
                    total: p.total_bytes,
                    speed: p.speed_bytes_per_sec,
                });
                if let Ok(mut live) = core.live.lock() {
                    live.insert(item_id.clone(), p);
                }
                tokio::time::sleep(PROGRESS_INTERVAL).await;
            }
        });
        let result = if hls {
            self.engine
                .download_hls(request, control, Some(progress_tx))
                .await
        } else {
            self.engine
                .download(request, control, Some(progress_tx))
                .await
        };
        forward.abort();
        let _ = forward.await;
        match result {
            Ok(outcome) => Finish::Done(outcome),
            Err(DownloadError::Cancelled) => Finish::Cancelled,
            Err(err) => Finish::Failed(err.to_string()),
        }
    }

    async fn resolve(
        &self,
        item: &DownloadItemRecord,
    ) -> Result<
        (
            String,
            Option<String>,
            Vec<(String, String)>,
            Option<ContentCipher>,
            bool,
        ),
        String,
    > {
        if let Some(host) = &self.plugins {
            let hoster = host.find(&item.url, PluginKind::Hoster).await;
            let candidates = self.account_candidates(hoster.as_ref(), &item.url).await?;
            let resolved = match self
                .resolve_with_accounts(host, candidates, &item.url)
                .await?
            {
                Some(resolved) => Some(resolved),
                None if hoster.as_ref().is_some_and(|m| m.prefer_ytdlp) && ytdlp::available() => {
                    match ytdlp::resolve_download(&item.url).await {
                        Ok(r) => Some(r),
                        Err(_) => Some(
                            host.resolve_download(&item.url)
                                .await
                                .map_err(|e| e.to_string())?,
                        ),
                    }
                }
                None if hoster.is_some() => Some(
                    host.resolve_download(&item.url)
                        .await
                        .map_err(|e| e.to_string())?,
                ),
                None => None,
            };
            if let Some(resolved) = resolved {
                let hls = resolved.hls || is_hls_url(&resolved.url);
                return Ok((
                    resolved.url,
                    resolved.filename,
                    resolved.headers.into_iter().collect(),
                    resolved.cipher,
                    hls,
                ));
            }
        }
        if self
            .engine
            .probe(&item.url, &[])
            .await
            .is_ok_and(|p| is_html(p.content_type.as_deref()))
        {
            if !ytdlp::available() {
                return Err(format!(
                    "unsupported link: {} is a web page no plugin handles (install yt-dlp to try it)",
                    item.url
                ));
            }
            let r = ytdlp::resolve_download(&item.url)
                .await
                .map_err(|e| e.to_string())?;
            let hls = r.hls || is_hls_url(&r.url);
            return Ok((
                r.url,
                r.filename,
                r.headers.into_iter().collect(),
                None,
                hls,
            ));
        }
        let hls = is_hls_url(&item.url);
        Ok((item.url.clone(), None, Vec::new(), None, hls))
    }

    async fn account_hosters(&self) -> Vec<String> {
        let mut ids: Vec<String> = match &self.plugins {
            Some(host) => host
                .list()
                .await
                .into_iter()
                .filter(|m| m.kind != PluginKind::Decrypter && m.supports_accounts)
                .map(|m| m.id)
                .collect(),
            None => Vec::new(),
        };
        ids.extend(solvers::SOLVER_SERVICES.iter().map(|id| (*id).to_owned()));
        ids
    }

    async fn login_and_record(
        &self,
        account_id: &str,
        hoster: &str,
        creds: &mut Credentials,
    ) -> Result<AccountView, CoreError> {
        if let Some(service) = solvers::service(hoster) {
            return self.login_solver(account_id, &service, creds).await;
        }
        let mut outcome = match &self.plugins {
            Some(host) => host.login(hoster, account_id, creds).await,
            None => Err(PluginError::NoPlugin(hoster.to_owned())),
        };
        let session = outcome.as_mut().ok().and_then(|info| info.session.take());
        let hosts = outcome
            .as_mut()
            .ok()
            .map(|info| std::mem::take(&mut info.hosts));
        let session = session.filter(|s| {
            let fits = s.len() <= MAX_SESSION_BYTES;
            if !fits {
                tracing::warn!(account_id, "login session over 64 KiB ignored");
            }
            fits
        });
        let (status, premium, expires_at, traffic_left, last_error) = match outcome {
            Ok(info) if !info.valid => (
                AccountStatus::Invalid,
                info.premium,
                info.expires_at,
                info.traffic_left_bytes,
                Some("login rejected".to_owned()),
            ),
            Ok(info) if info.expires_at.is_some_and(|exp| exp <= now()) => (
                AccountStatus::Expired,
                info.premium,
                info.expires_at,
                info.traffic_left_bytes,
                Some("account expired".to_owned()),
            ),
            Ok(info) => (
                AccountStatus::Valid,
                info.premium,
                info.expires_at,
                info.traffic_left_bytes,
                None,
            ),
            Err(err @ PluginError::Account { .. }) => (
                AccountStatus::Invalid,
                None,
                None,
                None,
                Some(err.to_string()),
            ),
            Err(err) => (
                AccountStatus::Unchecked,
                None,
                None,
                None,
                Some(err.to_string()),
            ),
        };
        if status == AccountStatus::Valid {
            self.logged_in_accounts
                .lock()
                .await
                .insert(account_id.to_owned());
        } else {
            self.logged_in_accounts.lock().await.remove(account_id);
        }
        let store = self.store.lock().await;
        if matches!(status, AccountStatus::Valid | AccountStatus::Invalid) {
            store
                .set_account_session(account_id, session.as_deref())
                .await?;
            creds.session = session;
        }
        if let Some(hosts) = hosts {
            store.set_account_hosts(account_id, &hosts).await?;
        }
        store
            .update_account_status(
                account_id,
                status,
                premium,
                expires_at,
                traffic_left,
                last_error.as_deref(),
            )
            .await?
            .ok_or_else(|| CoreError::NotFound(format!("account {account_id} not found")))
    }

    async fn login_solver(
        &self,
        account_id: &str,
        service: &solvers::Service,
        creds: &Credentials,
    ) -> Result<AccountView, CoreError> {
        let base = solvers::base_url(service, &creds.username);
        let outcome = solvers::balance(
            solvers::client(),
            service,
            &base,
            solvers::Credentials {
                username: &creds.username,
                password: &creds.password,
            },
        )
        .await;
        let (status, premium, last_error) = match outcome {
            Ok(_) => (AccountStatus::Valid, Some(true), None),
            Err(solvers::SolverError::InvalidKey) => (
                AccountStatus::Invalid,
                None,
                Some("invalid API key".to_owned()),
            ),
            Err(solvers::SolverError::NoBalance) => (
                AccountStatus::QuotaExhausted,
                None,
                Some("no balance".to_owned()),
            ),
            Err(err) => (AccountStatus::Unchecked, None, Some(err.to_string())),
        };
        let mut logged_in = self.logged_in_accounts.lock().await;
        if status == AccountStatus::Valid {
            logged_in.insert(account_id.to_owned());
        } else {
            logged_in.remove(account_id);
        }
        drop(logged_in);
        self.store
            .lock()
            .await
            .update_account_status(
                account_id,
                status,
                premium,
                None,
                None,
                last_error.as_deref(),
            )
            .await?
            .ok_or_else(|| CoreError::NotFound(format!("account {account_id} not found")))
    }

    async fn mark_account_error(
        &self,
        account: &AccountView,
        status: AccountStatus,
        message: &str,
    ) {
        if status == AccountStatus::Invalid {
            self.logged_in_accounts.lock().await.remove(&account.id);
        }
        let store = self.store.lock().await;
        if status == AccountStatus::Invalid
            && let Err(err) = store.set_account_session(&account.id, None).await
        {
            tracing::warn!(%err, account_id = %account.id, "could not clear account session");
        }
        let res = store
            .update_account_status(
                &account.id,
                status,
                account.premium,
                account.expires_at,
                account.traffic_left_bytes,
                Some(message),
            )
            .await;
        drop(store);
        if let Err(err) = res {
            tracing::warn!(%err, account_id = %account.id, "could not persist account failure");
        }
        self.accounts_changed().await;
    }

    async fn account_candidates(
        &self,
        hoster: Option<&PluginManifest>,
        url: &str,
    ) -> Result<Vec<(AccountView, String)>, String> {
        let own = hoster
            .filter(|m| m.supports_accounts)
            .map(|m| m.id.as_str());
        let url_host = Url::parse(url)
            .ok()
            .and_then(|u| u.host_str().map(str::to_ascii_lowercase))
            .unwrap_or_default();
        let accounts = self
            .store
            .lock()
            .await
            .list_accounts()
            .await
            .map_err(|e| e.to_string())?;
        let (mut own_accounts, mut multihost) = (Vec::new(), Vec::new());
        for account in accounts.into_iter().filter(usable) {
            if own == Some(account.hoster.as_str()) {
                own_accounts.push((account, url_host.clone()));
            } else if let Some(domain) = account.hosts.iter().find(|d| domain_covers(d, &url_host))
            {
                let domain = domain.to_ascii_lowercase();
                if !self.is_parked(&account.id, &domain) {
                    multihost.push((account, domain));
                }
            }
        }
        own_accounts.extend(multihost);
        Ok(own_accounts)
    }

    fn is_parked(&self, account_id: &str, domain: &str) -> bool {
        let Ok(mut parked) = self.parked.lock() else {
            return false;
        };
        parked.retain(|_, at| at.elapsed() < HOST_PARK);
        parked.contains_key(&(account_id.to_owned(), domain.to_owned()))
    }

    async fn resolve_with_accounts(
        &self,
        host: &QuickJsHost,
        candidates: Vec<(AccountView, String)>,
        url: &str,
    ) -> Result<Option<ResolvedDownload>, String> {
        for (account, domain) in candidates {
            let stored = self
                .store
                .lock()
                .await
                .account_credentials(&account.id)
                .await;
            let mut creds = match stored {
                Ok(Some(creds)) => creds,
                Ok(None) => continue,
                Err(err) => {
                    self.mark_account_error(&account, AccountStatus::Invalid, &err.to_string())
                        .await;
                    continue;
                }
            };
            let mut view = account;
            if creds.session.is_none() && !self.logged_in_accounts.lock().await.contains(&view.id) {
                match self.relogin(&view, &mut creds).await? {
                    Some(fresh) => view = fresh,
                    None => continue,
                }
            }
            let mut result = host
                .resolve_download_with(&view.hoster, url, &view.id, &creds)
                .await;
            if let Err(PluginError::Account {
                kind: AccountErrorKind::Invalid,
                ..
            }) = result
            {
                creds.session = None;
                match self.relogin(&view, &mut creds).await? {
                    Some(fresh) => view = fresh,
                    None => continue,
                }
                result = host
                    .resolve_download_with(&view.hoster, url, &view.id, &creds)
                    .await;
            }
            let (status, message) = match result {
                Ok(resolved) => return Ok(Some(resolved)),
                Err(PluginError::Account {
                    kind: AccountErrorKind::HostUnavailable,
                    message,
                }) => {
                    tracing::info!(account_id = %view.id, %domain, %message, "host parked");
                    if let Ok(mut parked) = self.parked.lock() {
                        parked.insert((view.id, domain), Instant::now());
                    }
                    continue;
                }
                Err(err) if !view.hosts.is_empty() => {
                    tracing::warn!(account_id = %view.id, %domain, %err, "multihost failed, host parked");
                    if let Ok(mut parked) = self.parked.lock() {
                        parked.insert((view.id, domain), Instant::now());
                    }
                    continue;
                }
                Err(PluginError::Account {
                    kind: AccountErrorKind::Invalid,
                    message,
                }) => (AccountStatus::Invalid, message),
                Err(PluginError::Account {
                    kind: AccountErrorKind::Quota,
                    message,
                }) => (AccountStatus::QuotaExhausted, message),
                Err(PluginError::NoPlugin(_)) => continue,
                Err(err) => return Err(err.to_string()),
            };
            self.mark_account_error(&view, status, &message).await;
        }
        Ok(None)
    }

    async fn relogin(
        &self,
        account: &AccountView,
        creds: &mut Credentials,
    ) -> Result<Option<AccountView>, String> {
        let view = self
            .login_and_record(&account.id, &account.hoster, creds)
            .await
            .map_err(|e| e.to_string())?;
        self.accounts_changed().await;
        Ok((view.status == AccountStatus::Valid).then_some(view))
    }

    async fn accounts_changed(&self) {
        self.refresh_covered().await;
        self.emit(CoreEvent::AccountsChanged);
    }

    async fn refresh_covered(&self) {
        let accounts = self.store.lock().await.list_accounts().await;
        let accounts = match accounts {
            Ok(accounts) => accounts,
            Err(err) => {
                tracing::warn!(%err, "could not refresh multihost domains");
                return;
            }
        };
        let domains = accounts
            .into_iter()
            .filter(usable)
            .flat_map(|a| a.hosts)
            .collect();
        if let Ok(mut covered) = self.covered.write() {
            *covered = domains;
        }
    }

    async fn maybe_extract(&self, package_id: &str) {
        let config = self.config.read().await.clone();
        let Ok(Some((package, members))) = self
            .claim_archives(package_id, config.extraction.auto_extract_enabled)
            .await
        else {
            return;
        };
        let folder = PathBuf::from(&package.download_folder);
        let mut passwords = package.passwords.clone();
        for pw in config.extraction.passwords {
            if !passwords.contains(&pw) {
                passwords.push(pw);
            }
        }
        let smart_subfolder = config.extraction.smart_subfolder;
        let delete_archives = config.extraction.delete_archives_after_extract;
        let paths: Vec<String> = members.iter().map(|(path, _)| path.clone()).collect();
        let refs: Vec<&str> = paths.iter().map(String::as_str).collect();
        for set in group_archive_sets(&refs) {
            let archive = Path::new(&set.base_name)
                .file_name()
                .map_or_else(String::new, |n| n.to_string_lossy().into_owned());
            let dest = set
                .parts
                .first()
                .and_then(|part| Path::new(part).parent())
                .map_or_else(|| folder.clone(), Path::to_path_buf);
            let pw = passwords.clone();
            let parts = set.parts.clone();
            let result = if set.is_complete() {
                tokio::task::spawn_blocking(move || {
                    extract_set_with_subfolder(&set, &dest, &pw, smart_subfolder)
                })
                .await
                .map_err(|e| e.to_string())
                .and_then(|r| r.map_err(|e| e.to_string()))
            } else {
                Err(format!("missing parts: {}", set.missing_parts.join(", ")))
            };
            if result.is_ok() && delete_archives {
                for part in &parts {
                    if let Err(err) = tokio::fs::remove_file(part).await {
                        tracing::warn!(%err, path = %part, "could not delete archive volume");
                    }
                }
            }
            self.emit(CoreEvent::PackageExtracted {
                package_id: package_id.to_owned(),
                archive,
                result,
            });
        }
        for (_, item) in members {
            if let Err(err) = self.set_status(&item.id, item.status, None).await {
                tracing::warn!(%err, "could not restore item status after extraction");
            }
        }
    }

    async fn claim_archives(
        &self,
        package_id: &str,
        default_enabled: bool,
    ) -> Result<Option<(DownloadPackageRecord, Vec<(String, DownloadItemRecord)>)>, StorageError>
    {
        let store = self.store.lock().await;
        let Some(package) = store
            .list_packages()
            .await?
            .into_iter()
            .find(|p| p.id == package_id)
        else {
            return Ok(None);
        };
        let items = store.list_items_by_package(package_id).await?;
        let done = |s| matches!(s, DownloadStatus::Completed | DownloadStatus::Skipped);
        if items.is_empty() || !items.iter().all(|i| done(i.status)) {
            return Ok(None);
        }
        let paths: Vec<String> = items
            .iter()
            .map(|i| {
                Path::new(i.effective_folder(&package))
                    .join(&i.filename)
                    .display()
                    .to_string()
            })
            .collect();
        let enabled_by_path: HashMap<&str, bool> = paths
            .iter()
            .zip(&items)
            .map(|(path, item)| (path.as_str(), item.auto_extract.unwrap_or(default_enabled)))
            .collect();
        let refs: Vec<&str> = paths.iter().map(String::as_str).collect();
        let in_sets: Vec<String> = group_archive_sets(&refs)
            .into_iter()
            .filter(|set| {
                set.parts
                    .iter()
                    .all(|part| enabled_by_path.get(part.as_str()).copied().unwrap_or(false))
            })
            .flat_map(|s| s.parts)
            .collect();
        let members: Vec<(String, DownloadItemRecord)> = paths
            .into_iter()
            .zip(items)
            .filter(|(path, _)| in_sets.contains(path))
            .collect();
        if members.is_empty() {
            return Ok(None);
        }
        for (_, item) in &members {
            store
                .update_item_status(&item.id, DownloadStatus::Extracting, None, now())
                .await?;
            self.emit(CoreEvent::ItemState {
                item_id: item.id.clone(),
                status: DownloadStatus::Extracting,
                error: None,
            });
        }
        Ok(Some((package, members)))
    }
}

fn validate_properties(update: &PropertiesUpdate) -> Result<PropertiesUpdate, CoreError> {
    let package_name = update.package_name.trim();
    if package_name.is_empty() {
        return Err(CoreError::InvalidInput(
            "package name must not be empty".to_owned(),
        ));
    }
    let download_folder = update.download_folder.trim();
    if download_folder.is_empty() {
        return Err(CoreError::InvalidInput(
            "download folder must not be empty".to_owned(),
        ));
    }
    let filename = match update.filename.as_deref() {
        Some(raw) => {
            let name = raw.trim();
            if name.is_empty()
                || name == "."
                || name == ".."
                || name.contains(['/', '\\', ':'])
                || name.bytes().any(|b| b < 0x20 || b == 0x7f)
            {
                return Err(CoreError::InvalidInput(
                    "filename must be a valid single file name".to_owned(),
                ));
            }
            Some(name.to_owned())
        }
        None => None,
    };
    let mut passwords = Vec::new();
    for pw in &update.passwords {
        let trimmed = pw.trim();
        if !trimmed.is_empty() && !passwords.iter().any(|existing| existing == trimmed) {
            passwords.push(trimmed.to_owned());
        }
    }
    Ok(PropertiesUpdate {
        package_name: package_name.to_owned(),
        download_folder: download_folder.to_owned(),
        filename,
        passwords,
        auto_extract: update.auto_extract,
    })
}

fn parse_content_cipher(cipher: &ContentCipher) -> Result<CtrCipher, &'static str> {
    if cipher.alg != "aes-128-ctr" {
        return Err("invalid content cipher");
    }
    let key: [u8; 16] = BASE64_STANDARD
        .decode(&cipher.key)
        .ok()
        .and_then(|v| v.try_into().ok())
        .ok_or("invalid content cipher")?;
    let iv: [u8; 16] = BASE64_STANDARD
        .decode(&cipher.iv)
        .ok()
        .and_then(|v| v.try_into().ok())
        .ok_or("invalid content cipher")?;
    Ok(CtrCipher::new(key, iv))
}

pub(crate) fn is_hls_url(url: &str) -> bool {
    Url::parse(url).is_ok_and(|u| u.path().to_ascii_lowercase().ends_with(".m3u8"))
}

fn usable(account: &AccountView) -> bool {
    account.enabled
        && matches!(
            account.status,
            AccountStatus::Valid | AccountStatus::Unchecked
        )
}

fn queued_item(package_id: &str, record: &StagedLinkRecord) -> DownloadItemRecord {
    let link = &record.link;
    DownloadItemRecord {
        id: new_id(),
        package_id: package_id.to_owned(),
        url: link.url.clone(),
        host: link.host.clone(),
        filename: link.filename.clone(),
        download_folder: None,
        final_size: link.file_size,
        status: DownloadStatus::Queued,
        priority: link.priority,
        enabled: link.enabled,
        auto_extract: link.auto_extract,
        checksum_spec: None,
        byte_map: None,
        retries: 0,
        last_error: None,
        created_at: now(),
        updated_at: now(),
    }
}

const fn special_options(config: &AppConfig) -> SpecialPackageOptions {
    SpecialPackageOptions {
        various_enabled: config.various_package_enabled,
        various_limit: config.various_package_limit,
        offline_enabled: config.offline_package_enabled,
    }
}

type StagedPlacements = HashMap<String, (String, String)>;

fn spawn_crawl_stream_consumer(
    core: Arc<LocalCore>,
    mut rx: mpsc::UnboundedReceiver<CrawlStreamEvent>,
    effective_dir: String,
    plain_dir: String,
    options: SpecialPackageOptions,
) -> tokio::task::JoinHandle<Result<StagedPlacements, CoreError>> {
    tokio::spawn(async move {
        let mut url_to_id: HashMap<String, String> = HashMap::new();
        let mut placements: StagedPlacements = HashMap::new();
        let mut flush = tokio::time::interval(STREAM_FLUSH_INTERVAL);
        flush.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let mut dirty = false;
        let mut emitted_first = false;

        loop {
            tokio::select! {
                biased;
                maybe = rx.recv() => {
                    let Some(event) = maybe else {
                        break;
                    };
                    match event {
                        CrawlStreamEvent::Discovered(packages) => {
                            core.stage_discovered(
                                packages,
                                &effective_dir,
                                options,
                                &mut url_to_id,
                                &mut placements,
                            )
                            .await?;
                            if emitted_first {
                                dirty = true;
                            } else {
                                core.emit(CoreEvent::LinkGrabberChanged);
                                emitted_first = true;
                                dirty = false;
                            }
                        }
                        CrawlStreamEvent::Checked(link) => {
                            if let Some(id) = url_to_id.get(&link.url) {
                                core.update_staged_checked(
                                    id,
                                    link,
                                    &plain_dir,
                                    options,
                                    &mut placements,
                                )
                                .await?;
                                dirty = true;
                            }
                        }
                        CrawlStreamEvent::Dropped { url } => {
                            if let Some(id) = url_to_id.remove(&url) {
                                placements.remove(&url);
                                core.delete_staged_by_id(&id).await?;
                                dirty = true;
                            }
                        }
                    }
                }
                _ = flush.tick(), if dirty => {
                    core.emit(CoreEvent::LinkGrabberChanged);
                    dirty = false;
                }
            }
        }
        if dirty {
            core.emit(CoreEvent::LinkGrabberChanged);
        }
        Ok(placements)
    })
}

fn apply_staged_placements(
    report: &mut IngestReport,
    placements: &HashMap<String, (String, String)>,
) {
    let mut rebuilt: Vec<GrabbedPackage> = Vec::new();
    for pkg in std::mem::take(&mut report.packages) {
        for link in pkg.links {
            let (name, folder) = placements
                .get(&link.url)
                .cloned()
                .unwrap_or_else(|| (pkg.name.clone(), pkg.download_folder.clone()));
            if let Some(existing) = rebuilt.iter_mut().find(|p| p.name == name) {
                existing.links.push(link);
            } else {
                rebuilt.push(GrabbedPackage {
                    name,
                    download_folder: folder,
                    links: vec![link],
                });
            }
        }
    }
    report.packages = rebuilt;
}

fn reconcile_staged_packages(
    existing: Vec<StagedLinkRecord>,
    report: &mut IngestReport,
    effective_dir: &str,
    options: SpecialPackageOptions,
) -> Vec<StagedLinkRecord> {
    let mut real_folders: HashMap<String, String> = HashMap::new();
    let mut existing_various_counts: HashMap<String, usize> = HashMap::new();
    let mut existing_special: HashMap<String, Vec<StagedLinkRecord>> = HashMap::new();

    for rec in existing {
        if !is_special_package_name(&rec.package_name) {
            real_folders
                .entry(rec.package_name)
                .or_insert(rec.download_folder);
            continue;
        }
        let Some(candidate) = rec
            .link
            .desired_package
            .as_deref()
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
        else {
            continue;
        };
        if rec.package_name == VARIOUS_PACKAGE_NAME {
            *existing_various_counts
                .entry(candidate.clone())
                .or_insert(0) += 1;
        }
        existing_special.entry(candidate).or_default().push(rec);
    }

    let mut incoming_various_counts: HashMap<String, usize> = HashMap::new();
    for pkg in &report.packages {
        if !is_special_package_name(&pkg.name) {
            real_folders
                .entry(pkg.name.clone())
                .or_insert_with(|| pkg.download_folder.clone());
            continue;
        }
        if pkg.name == VARIOUS_PACKAGE_NAME {
            for link in &pkg.links {
                if let Some(candidate) = link.desired_package.as_deref().filter(|s| !s.is_empty()) {
                    *incoming_various_counts
                        .entry(candidate.to_owned())
                        .or_insert(0) += 1;
                }
            }
        }
    }

    if options.various_active() {
        for (candidate, in_count) in incoming_various_counts {
            if real_folders.contains_key(&candidate) {
                continue;
            }
            let existing_count = existing_various_counts
                .get(&candidate)
                .copied()
                .unwrap_or(0);
            if in_count + existing_count > options.various_limit {
                real_folders.insert(candidate, effective_dir.to_owned());
            }
        }
    }

    let mut promoted = Vec::new();
    for (candidate, target_folder) in &real_folders {
        if let Some(records) = existing_special.remove(candidate) {
            for mut rec in records {
                rec.package_name.clone_from(candidate);
                rec.download_folder.clone_from(target_folder);
                promoted.push(rec);
            }
        }
    }

    report.packages = rebuild_report_packages(std::mem::take(&mut report.packages), &real_folders);
    promoted
}

fn rebuild_report_packages(
    packages: Vec<GrabbedPackage>,
    real_folders: &HashMap<String, String>,
) -> Vec<GrabbedPackage> {
    let mut index_by_key: HashMap<(String, String), usize> = HashMap::new();
    let mut out: Vec<GrabbedPackage> = Vec::new();

    for pkg in packages {
        let special = is_special_package_name(&pkg.name);
        for link in pkg.links {
            let (name, folder) = if special
                && let Some(candidate) = link.desired_package.as_deref().filter(|s| !s.is_empty())
                && let Some(target_folder) = real_folders.get(candidate)
            {
                (candidate.to_owned(), target_folder.clone())
            } else {
                (pkg.name.clone(), pkg.download_folder.clone())
            };
            let key = (name.clone(), folder.clone());
            if let Some(&idx) = index_by_key.get(&key) {
                out[idx].links.push(link);
            } else {
                let idx = out.len();
                index_by_key.insert(key, idx);
                out.push(GrabbedPackage {
                    name,
                    download_folder: folder,
                    links: vec![link],
                });
            }
        }
    }
    out
}

struct MoveJob {
    item_id: String,
    status: DownloadStatus,
    old_folder: String,
    new_folder: String,
    old_filename: String,
    new_filename: String,
}

fn collect_move_jobs(
    package: &DownloadPackageRecord,
    items: &[DownloadItemRecord],
    item_id: Option<&str>,
    resolved_folder: &str,
    new_filename: Option<&str>,
    is_active: impl Fn(&DownloadItemRecord) -> bool,
) -> Vec<MoveJob> {
    let mut jobs = Vec::new();
    for item in items {
        if item_id.is_some() && item_id != Some(item.id.as_str()) {
            continue;
        }
        if is_active(item) {
            continue;
        }
        let old_folder = item.effective_folder(package).to_owned();
        let target_name = if item_id.is_some() {
            new_filename.unwrap_or(&item.filename)
        } else {
            &item.filename
        };
        if old_folder != resolved_folder || target_name != item.filename {
            jobs.push(MoveJob {
                item_id: item.id.clone(),
                status: item.status,
                old_folder,
                new_folder: resolved_folder.to_owned(),
                old_filename: item.filename.clone(),
                new_filename: target_name.to_owned(),
            });
        }
    }
    jobs
}

async fn relocate_jobs(
    jobs: Vec<MoveJob>,
    policy: CollisionPolicy,
) -> Result<HashMap<String, String>, CoreError> {
    let mut renamed = HashMap::new();
    for job in jobs {
        let item_id = job.item_id.clone();
        let outcome = tokio::task::spawn_blocking(move || {
            if matches!(
                job.status,
                DownloadStatus::Completed | DownloadStatus::Skipped
            ) {
                let src = Path::new(&job.old_folder).join(&job.old_filename);
                relocate_file(&src, Path::new(&job.new_folder), &job.new_filename, policy)
            } else {
                relocate_part_file(
                    Path::new(&job.old_folder),
                    Path::new(&job.new_folder),
                    &job.old_filename,
                    &job.new_filename,
                    policy,
                )
            }
        })
        .await
        .map_err(|err| CoreError::InvalidInput(format!("file relocation task failed: {err}")))?
        .map_err(StorageError::Io)?;
        if let RelocateOutcome::Moved(path) = outcome
            && let Some(name) = path.file_name()
        {
            renamed.insert(item_id, name.to_string_lossy().into_owned());
        }
    }
    Ok(renamed)
}

async fn delete_download_files(
    doomed: &[(PathBuf, String, bool)],
    default_dir: &Path,
) -> Result<(), CoreError> {
    let mut failed = Vec::new();
    for (folder, filename, completed) in doomed {
        let final_path = folder.join(filename);
        let part = part_path_for(&final_path);
        let mut paths = vec![hls_sidecar_path_for(&part), part];
        if *completed {
            paths.push(final_path);
        }
        for path in paths {
            if !remove_file_patiently(&path).await {
                failed.push(path.display().to_string());
            }
        }
    }
    let mut folders: Vec<&PathBuf> = doomed.iter().map(|(folder, _, _)| folder).collect();
    folders.dedup();
    for folder in folders {
        if folder.as_path() != default_dir {
            let _ = tokio::fs::remove_dir(folder).await;
        }
    }
    if failed.is_empty() {
        Ok(())
    } else {
        Err(CoreError::DeleteFiles(failed.join(", ")))
    }
}

async fn remove_file_patiently(path: &Path) -> bool {
    for _ in 0..20 {
        match tokio::fs::remove_file(path).await {
            Ok(()) => return true,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return true,
            Err(_) => tokio::time::sleep(Duration::from_millis(100)).await,
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::{BASE64_STANDARD, ContentCipher, CtrCipher, parse_content_cipher};
    use base64::Engine;

    #[test]
    fn parse_content_cipher_validates_alg_and_lengths() {
        let key_bytes = [0x11u8; 16];
        let iv_bytes = [0x22u8; 16];
        let valid = ContentCipher {
            alg: "aes-128-ctr".to_owned(),
            key: BASE64_STANDARD.encode(key_bytes),
            iv: BASE64_STANDARD.encode(iv_bytes),
        };
        assert_eq!(
            parse_content_cipher(&valid),
            Ok(CtrCipher::new(key_bytes, iv_bytes))
        );

        let bad_alg = ContentCipher {
            alg: "aes-256-ctr".to_owned(),
            ..valid.clone()
        };
        assert_eq!(
            parse_content_cipher(&bad_alg),
            Err("invalid content cipher")
        );

        let short_key = ContentCipher {
            key: BASE64_STANDARD.encode([0x11u8; 15]),
            ..valid.clone()
        };
        assert_eq!(
            parse_content_cipher(&short_key),
            Err("invalid content cipher")
        );

        let short_iv = ContentCipher {
            iv: BASE64_STANDARD.encode([0x22u8; 15]),
            ..valid
        };
        assert_eq!(
            parse_content_cipher(&short_iv),
            Err("invalid content cipher")
        );
    }
}
