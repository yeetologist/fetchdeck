use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::{Duration, Instant, SystemTime};

use regex::Regex;
use reqwest::Client;
use rquickjs::function::{Async, Func, Opt, This};
use rquickjs::promise::MaybePromise;
use rquickjs::{
    AsyncContext, AsyncRuntime, CatchResultExt, Ctx, Exception, Function, Module, Object, Value,
};
use serde::de::DeserializeOwned;
use tokio::sync::{Mutex, RwLock};

use crate::{
    OnlineCheckResult, PluginError, PluginKind, PluginManifest, ResolvedDownload, net, ytdlp,
};

const PLUGIN_GLOBAL: &str = "__fetchdeckPlugin";
const HOST_GLOBAL: &str = "__fetchdeckHost";
const WATCH_INTERVAL: Duration = Duration::from_secs(2);

/// Sandbox limits; the defaults are the production policy.
#[derive(Debug, Clone)]
pub struct HostConfig {
    pub call_timeout: Duration,
    pub memory_limit: usize,
    /// Lets `http.fetch` reach loopback / LAN addresses (tests only).
    pub allow_private_network: bool,
}

impl Default for HostConfig {
    fn default() -> Self {
        Self {
            call_timeout: Duration::from_secs(30),
            memory_limit: 64 * 1024 * 1024,
            allow_private_network: false,
        }
    }
}

/// Loads every `*.js` bundle in a directory, each into its own `QuickJS` runtime.
pub struct QuickJsHost {
    dir: PathBuf,
    config: HostConfig,
    plugins: RwLock<Vec<Arc<Loaded>>>,
}

struct Loaded {
    file: PathBuf,
    modified: SystemTime,
    source: String,
    manifest: PluginManifest,
    patterns: Vec<Regex>,
    client: Client,
    /// `None` after a timeout / OOM: rebuilt from `source` on the next call.
    instance: Mutex<Option<Instance>>,
}

struct Instance {
    _runtime: AsyncRuntime,
    context: AsyncContext,
    deadline: Arc<StdMutex<Option<Instant>>>,
}

fn caught<T>(ctx: &Ctx<'_>, result: rquickjs::Result<T>) -> Result<T, PluginError> {
    result.catch(ctx).map_err(|err| {
        let message = err.to_string();
        if message.contains("out of memory") {
            PluginError::OutOfMemory
        } else if message.contains("interrupted") {
            PluginError::Timeout
        } else {
            PluginError::Execution(message)
        }
    })
}

fn stringify<'js>(ctx: &Ctx<'js>, value: Value<'js>) -> Result<String, PluginError> {
    let json = caught(ctx, ctx.json_stringify(value))?;
    json.map_or_else(|| Ok("null".to_owned()), |s| s.to_string())
        .map_err(|e| PluginError::Execution(e.to_string()))
}

/// Flattens the call deadline and rquickjs' scheduler error into one result.
async fn bounded<T>(
    timeout: Duration,
    run: impl Future<Output = Result<Result<T, PluginError>, rquickjs::runtime::JobError>>,
) -> Result<T, PluginError> {
    match tokio::time::timeout(timeout, run).await {
        Err(_) => Err(PluginError::Timeout),
        Ok(Err(job)) => Err(PluginError::Execution(job.to_string())),
        Ok(Ok(result)) => result,
    }
}

fn parse<T: DeserializeOwned>(json: &str) -> Result<T, PluginError> {
    serde_json::from_str(json).map_err(|e| PluginError::InvalidResult(e.to_string()))
}

/// Builds the `HostContext` object handed to plugin methods: `http.fetch` and `log.*` only.
fn host_object<'js>(
    ctx: &Ctx<'js>,
    id: &str,
    client: Client,
    allow_private: bool,
) -> rquickjs::Result<Object<'js>> {
    let fetch = Function::new(
        ctx.clone(),
        Async(
            move |ctx: Ctx<'js>, url: String, options: Opt<Value<'js>>| {
                let client = client.clone();
                let options = options
                    .0
                    .filter(|v| !v.is_undefined() && !v.is_null())
                    .map(|v| ctx.json_stringify(v))
                    .transpose()
                    .map(|json| json.flatten().map(|s| s.to_string()));
                async move {
                    let options = match options {
                        Ok(Some(Ok(json))) => {
                            serde_json::from_str(&json).map_err(|e| e.to_string())
                        }
                        Ok(None) => Ok(net::FetchOptions::default()),
                        Ok(Some(Err(e))) | Err(e) => Err(e.to_string()),
                    };
                    let response = match options {
                        Ok(options) => net::fetch(&client, &url, options, allow_private).await,
                        Err(e) => Err(format!("invalid fetch options: {e}")),
                    };
                    let json =
                        response.and_then(|r| serde_json::to_string(&r).map_err(|e| e.to_string()));
                    match json {
                        Ok(json) => ctx.json_parse(json),
                        Err(message) => Err(Exception::throw_message(&ctx, &message)),
                    }
                }
            },
        ),
    )?;
    let http = Object::new(ctx.clone())?;
    http.set("fetch", fetch)?;
    let log = Object::new(ctx.clone())?;
    let plugin = id.to_owned();
    let p = plugin.clone();
    log.set(
        "debug",
        Func::from(move |m: String| tracing::debug!(plugin = %p, "{m}")),
    )?;
    let p = plugin.clone();
    log.set(
        "info",
        Func::from(move |m: String| tracing::info!(plugin = %p, "{m}")),
    )?;
    let p = plugin.clone();
    log.set(
        "warn",
        Func::from(move |m: String| tracing::warn!(plugin = %p, "{m}")),
    )?;
    log.set(
        "error",
        Func::from(move |m: String| tracing::error!(plugin = %plugin, "{m}")),
    )?;
    let host = Object::new(ctx.clone())?;
    host.set("http", http)?;
    host.set("log", log)?;
    Ok(host)
}

impl Instance {
    /// Evaluates the bundle, installs the host object and returns the manifest JSON.
    async fn new(
        name: &str,
        source: &str,
        client: &Client,
        config: &HostConfig,
    ) -> Result<(Self, String), PluginError> {
        let exec = |e: rquickjs::Error| PluginError::Execution(e.to_string());
        let runtime = AsyncRuntime::new().map_err(exec)?;
        runtime.set_memory_limit(config.memory_limit).await;
        let deadline = Arc::new(StdMutex::new(Some(Instant::now() + config.call_timeout)));
        let check = Arc::clone(&deadline);
        runtime
            .set_interrupt_handler(Some(Box::new(move || {
                check
                    .lock()
                    .ok()
                    .and_then(|d| *d)
                    .is_some_and(|d| Instant::now() >= d)
            })))
            .await;
        let context = AsyncContext::full(&runtime).await.map_err(exec)?;
        let allow_private = config.allow_private_network;
        let load = context.async_with(async |ctx| -> Result<String, PluginError> {
            let declared = caught(&ctx, Module::declare(ctx.clone(), name, source))?;
            let (module, promise) = caught(&ctx, declared.eval())?;
            caught(&ctx, promise.into_future::<()>().await)?;
            let plugin: Object = caught(&ctx, module.get("default"))?;
            let manifest_json = stringify(&ctx, caught(&ctx, plugin.get("manifest"))?)?;
            let id = parse::<PluginManifest>(&manifest_json)?.id;
            let host = caught(&ctx, host_object(&ctx, &id, client.clone(), allow_private))?;
            caught(&ctx, ctx.globals().set(PLUGIN_GLOBAL, plugin))?;
            caught(&ctx, ctx.globals().set(HOST_GLOBAL, host))?;
            Ok(manifest_json)
        });
        let manifest = bounded(config.call_timeout, load).await?;
        let instance = Self {
            _runtime: runtime,
            context,
            deadline,
        };
        instance.arm(None);
        Ok((instance, manifest))
    }

    fn arm(&self, deadline: Option<Instant>) {
        if let Ok(mut slot) = self.deadline.lock() {
            *slot = deadline;
        }
    }

    /// Calls `plugin[method](host?, url)`, awaits a returned promise and returns its JSON.
    async fn call(
        &self,
        method: &str,
        url: &str,
        with_host: bool,
        timeout: Duration,
    ) -> Result<String, PluginError> {
        self.arm(Some(Instant::now() + timeout));
        let run = self
            .context
            .async_with(async |ctx| -> Result<String, PluginError> {
                let plugin: Object = caught(&ctx, ctx.globals().get(PLUGIN_GLOBAL))?;
                let function: Function = caught(&ctx, plugin.get(method))?;
                let returned: MaybePromise = if with_host {
                    let host: Value = caught(&ctx, ctx.globals().get(HOST_GLOBAL))?;
                    caught(&ctx, function.call((This(plugin), host, url)))?
                } else {
                    caught(&ctx, function.call((This(plugin), url)))?
                };
                let value: Value = caught(&ctx, returned.into_future().await)?;
                stringify(&ctx, value)
            });
        let result = bounded(timeout, run).await;
        self.arm(None);
        result
    }
}

impl QuickJsHost {
    /// Loads all bundles in `dir` (failures are logged and skipped).
    pub async fn new(dir: impl Into<PathBuf>, config: HostConfig) -> Self {
        let host = Self {
            dir: dir.into(),
            config,
            plugins: RwLock::new(Vec::new()),
        };
        host.reload().await;
        host
    }

    /// Polls the bundle directory every 2 s until the host is dropped.
    pub fn watch(self: &Arc<Self>) -> tokio::task::JoinHandle<()> {
        let weak = Arc::downgrade(self);
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(WATCH_INTERVAL).await;
                let Some(host) = weak.upgrade() else { break };
                host.reload().await;
            }
        })
    }

    /// Re-scans the directory: loads new / changed bundles, drops removed ones. A bundle that
    /// fails to (re)load keeps its previous version; duplicate ids keep the first file by name.
    pub async fn reload(&self) {
        let current = self.plugins.read().await.clone();
        let mut next: Vec<Arc<Loaded>> = Vec::new();
        for (file, modified) in bundle_files(&self.dir) {
            let old = current.iter().find(|p| p.file == file);
            let loaded = match old {
                Some(p) if p.modified == modified => Some(Arc::clone(p)),
                _ => match self.load(&file, modified).await {
                    Ok(p) => Some(Arc::new(p)),
                    // shortcut: a broken bundle is retried (and logged) on every poll, remember failed mtimes if logs get noisy.
                    Err(err) => {
                        tracing::warn!(file = %file.display(), %err, "plugin bundle failed to load");
                        old.cloned()
                    }
                },
            };
            let Some(plugin) = loaded else { continue };
            if next.iter().any(|p| p.manifest.id == plugin.manifest.id) {
                tracing::warn!(file = %file.display(), id = %plugin.manifest.id, "duplicate plugin id ignored");
                continue;
            }
            next.push(plugin);
        }
        *self.plugins.write().await = next;
    }

    async fn load(&self, file: &Path, modified: SystemTime) -> Result<Loaded, PluginError> {
        let source =
            std::fs::read_to_string(file).map_err(|e| PluginError::Execution(e.to_string()))?;
        let client = net::client(self.config.allow_private_network)
            .map_err(|e| PluginError::Http(e.to_string()))?;
        let name = file
            .file_name()
            .map_or_else(String::new, |n| n.to_string_lossy().into_owned());
        let (instance, manifest_json) =
            Instance::new(&name, &source, &client, &self.config).await?;
        let manifest: PluginManifest = parse(&manifest_json)?;
        let patterns = manifest
            .url_patterns
            .iter()
            .map(|p| {
                Regex::new(p).map_err(|e| PluginError::InvalidResult(format!("urlPatterns: {e}")))
            })
            .collect::<Result<_, _>>()?;
        Ok(Loaded {
            file: file.to_path_buf(),
            modified,
            source,
            manifest,
            patterns,
            client,
            instance: Mutex::new(Some(instance)),
        })
    }

    #[must_use]
    pub async fn list(&self) -> Vec<PluginManifest> {
        self.plugins
            .read()
            .await
            .iter()
            .map(|p| p.manifest.clone())
            .collect()
    }

    /// First plugin of `kind` whose `urlPatterns` match and whose `canHandle` agrees.
    pub async fn find(&self, url: &str, kind: PluginKind) -> Option<PluginManifest> {
        self.find_loaded(url, kind)
            .await
            .map(|p| p.manifest.clone())
    }

    async fn find_loaded(&self, url: &str, kind: PluginKind) -> Option<Arc<Loaded>> {
        let plugins = self.plugins.read().await.clone();
        for plugin in plugins {
            if plugin.manifest.kind != kind || !plugin.patterns.iter().any(|re| re.is_match(url)) {
                continue;
            }
            let handles = self.call(&plugin, "canHandle", url, false).await;
            if handles.is_ok_and(|json| json == "true") {
                return Some(plugin);
            }
        }
        None
    }

    async fn call(
        &self,
        plugin: &Loaded,
        method: &str,
        url: &str,
        with_host: bool,
    ) -> Result<String, PluginError> {
        let mut slot = plugin.instance.lock().await;
        if slot.is_none() {
            let name = plugin.file.display().to_string();
            *slot = Some(
                Instance::new(&name, &plugin.source, &plugin.client, &self.config)
                    .await?
                    .0,
            );
        }
        let result = match slot.as_ref() {
            Some(instance) => {
                instance
                    .call(method, url, with_host, self.config.call_timeout)
                    .await
            }
            None => Err(PluginError::Execution(
                "plugin instance unavailable".to_owned(),
            )),
        };
        // `QuickJS` state is unreliable after an interrupt or allocation failure.
        if matches!(result, Err(PluginError::Timeout | PluginError::OutOfMemory)) {
            *slot = None;
        }
        result
    }

    pub async fn check_online(&self, url: &str) -> Result<OnlineCheckResult, PluginError> {
        match self.find_loaded(url, PluginKind::Hoster).await {
            Some(plugin) => parse(&self.call(&plugin, "checkOnline", url, true).await?),
            None if ytdlp::available() => ytdlp::check_online(url).await,
            None => Err(PluginError::NoPlugin(url.to_owned())),
        }
    }

    pub async fn resolve_download(&self, url: &str) -> Result<ResolvedDownload, PluginError> {
        match self.find_loaded(url, PluginKind::Hoster).await {
            Some(plugin) => parse(&self.call(&plugin, "resolveDownload", url, true).await?),
            None if ytdlp::available() => ytdlp::resolve_download(url).await,
            None => Err(PluginError::NoPlugin(url.to_owned())),
        }
    }

    pub async fn decrypt_links(&self, url: &str) -> Result<Vec<String>, PluginError> {
        match self.find_loaded(url, PluginKind::Decrypter).await {
            Some(plugin) => parse(&self.call(&plugin, "decryptLinks", url, true).await?),
            None => Err(PluginError::NoPlugin(url.to_owned())),
        }
    }
}

/// `*.js` files in `dir` sorted by path, with their modification times.
fn bundle_files(dir: &Path) -> Vec<(PathBuf, SystemTime)> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut files: Vec<(PathBuf, SystemTime)> = entries
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|ext| ext == "js"))
        .filter_map(|p| {
            let modified = std::fs::metadata(&p).and_then(|m| m.modified()).ok()?;
            Some((p, modified))
        })
        .collect();
    files.sort();
    files
}
