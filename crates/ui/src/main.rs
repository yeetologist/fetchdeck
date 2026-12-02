//! `FetchDeck` desktop app (GPUI shell over the in-process or remote core).

mod favicons;
mod shell;
mod state;
mod tables;
mod theme;

use std::error::Error;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

use fetchdeck_core::client::CoreClient;
use fetchdeck_core::storage::QueueStore;
use fetchdeck_plugin_rt::{HostConfig, QuickJsHost};
use gpui_kit::component::theme::ThemeRegistry;
use gpui_kit::{
    AppContext, Bounds, KeyBinding, TitlebarOptions, WindowBounds, WindowOptions, px, size,
};
use tokio::runtime::{Handle, Runtime};
use url::Url;

use crate::shell::{
    ConfirmSelected, CopySelectedUrls, CursorDown, CursorUp, MovePackagesBottom, MovePackagesDown,
    MovePackagesTop, MovePackagesUp, PasteLinks, RemoveSelected, SelectAllRows, Shell,
    ShiftSelectDown, ShiftSelectFirst, ShiftSelectLast, ShiftSelectPageDown, ShiftSelectPageUp,
    ShiftSelectUp, ToggleSelected, TreeCollapseOrParent, TreeExpand,
};

/// Key context gpui-component's `DataTable` sets on its focused element.
const TABLE_CONTEXT: &str = "DataTable";
// `KeyBinding::new` parses without an OS, so the `secondary-` modifier is rejected there.
const COPY_KEY: &str = if cfg!(target_os = "macos") {
    "cmd-c"
} else {
    "ctrl-c"
};
const PASTE_KEY: &str = if cfg!(target_os = "macos") {
    "cmd-v"
} else {
    "ctrl-v"
};
const SELECT_ALL_KEY: &str = if cfg!(target_os = "macos") {
    "cmd-a"
} else {
    "ctrl-a"
};
const SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(3);
const USAGE: &str = "Usage: fetchdeck [--connect <url> [--token <token>]]";

type BoxError = Box<dyn Error + Send + Sync>;

#[derive(Debug, PartialEq, Eq)]
enum LaunchMode {
    Local,
    Remote { url: Url, token: String },
}

fn parse_launch_mode<I, S>(args: I, env_token: Option<String>) -> Result<LaunchMode, String>
where
    I: IntoIterator<Item = S>,
    S: Into<String>,
{
    let mut connect: Option<String> = None;
    let mut token: Option<String> = None;
    let mut iter = args.into_iter().map(Into::into);
    while let Some(arg) = iter.next() {
        match arg.as_str() {
            "--connect" => {
                connect = Some(
                    iter.next()
                        .ok_or_else(|| "--connect requires a server URL".to_owned())?,
                );
            }
            "--token" => {
                token = Some(
                    iter.next()
                        .ok_or_else(|| "--token requires a value".to_owned())?,
                );
            }
            other => return Err(format!("unknown argument: {other}")),
        }
    }
    let Some(raw_url) = connect else {
        if token.is_some() {
            return Err("--token requires --connect <url>".to_owned());
        }
        return Ok(LaunchMode::Local);
    };
    let url = Url::parse(&raw_url).map_err(|err| format!("invalid --connect URL: {err}"))?;
    if !matches!(url.scheme(), "http" | "https") || !url.has_host() {
        return Err("--connect URL must be an http:// or https:// URL".to_owned());
    }
    let resolved_token = token
        .or(env_token)
        .map(|t| t.trim().to_owned())
        .filter(|t| !t.is_empty())
        .ok_or_else(|| "missing API token: pass --token or set FETCHDECK_TOKEN".to_owned())?;
    Ok(LaunchMode::Remote {
        url,
        token: resolved_token,
    })
}

fn data_dir() -> PathBuf {
    std::env::var_os("FETCHDECK_DATA_DIR")
        .map(PathBuf::from)
        .or_else(|| dirs::data_local_dir().map(|d| d.join("FetchDeck")))
        .unwrap_or_else(|| PathBuf::from("FetchDeck"))
}

async fn open_core(data: &Path) -> Result<CoreClient, BoxError> {
    tokio::fs::create_dir_all(data).await?;
    let store = QueueStore::open_local(&data.join("fetchdeck.db")).await?;
    let plugin_dir = data.join("plugins");
    tokio::fs::create_dir_all(&plugin_dir).await?;
    let host_config = HostConfig {
        manifest_cache_path: Some(data.join("plugin-manifest-cache.json")),
        ..HostConfig::default()
    };
    let host = Arc::new(QuickJsHost::new(plugin_dir, host_config).await);
    drop(host.watch());
    let core = CoreClient::new(store, Some(host)).await?;
    let mut config = core.config().await;
    if let Some(dir) = state::first_run_download_dir(&config.default_download_dir, data) {
        config.default_download_dir = dir.display().to_string();
        core.update_config(config).await?;
    }
    drop(core.spawn_clipboard_monitor());
    drop(core.spawn_folder_watch(data.join("folderwatch")));
    drop(core.spawn_scheduler());
    drop(core.spawn_plugin_updater());
    core.spawn_keep_awake();
    Ok(core)
}

/// Saves progress before exit; a stuck socket must not hang it.
fn shutdown(rt: &Handle, core: &CoreClient) {
    if rt
        .block_on(async { tokio::time::timeout(SHUTDOWN_TIMEOUT, core.shutdown()).await })
        .is_err()
    {
        tracing::warn!("core shutdown timed out");
    }
}

fn run(mode: LaunchMode) -> Result<(), BoxError> {
    let rt = Runtime::new()?;
    let data = data_dir();
    let prefs_path = theme::UiPrefs::file_path(&data);
    let themes_dir = theme::UiPrefs::themes_dir(&data);
    let ui_prefs = theme::UiPrefs::load(&prefs_path);
    let (core, remote, token_path, favicon_dir) = match mode {
        LaunchMode::Local => {
            let core = rt.block_on(open_core(&data))?;
            let config = rt.block_on(core.config());
            if let Some(addr) = config.api_bind {
                match fetchdeck_server::load_or_create_token(&data) {
                    Ok((token, path)) => {
                        tracing::info!(
                            %addr,
                            token_file = %path.display(),
                            "starting remote API server"
                        );
                        let srv_core = core.clone();
                        rt.spawn(async move {
                            if let Err(err) = fetchdeck_server::serve(srv_core, addr, token).await {
                                tracing::error!(%err, %addr, "remote API server failed");
                            }
                        });
                    }
                    Err(err) => {
                        tracing::error!(%err, "failed to load or create API token");
                    }
                }
            }
            let favicons = Some(data.join("favicons"));
            (core, false, Some(data.join("api-token")), favicons)
        }
        LaunchMode::Remote { url, token } => {
            let core = rt.block_on(CoreClient::connect(url, token))?;
            // The monitor tokio::spawns, which panics outside the runtime.
            let _rt = rt.enter();
            drop(core.spawn_clipboard_monitor());
            (core, true, None, Some(data.join("favicons")))
        }
    };
    let config = rt.block_on(core.config());
    if config.clicknload_enabled {
        // shortcut: Click'n'Load toggle applies after restart, upgrade by following a config watch channel like the clipboard toggle
        rt.spawn(fetchdeck_server::spawn_clicknload(core.clone()));
    }
    let handle = rt.handle().clone();
    gpui_kit::application()
        .with_assets(gpui_kit::assets::Assets)
        .run(move |cx| {
            gpui_kit::init(cx);
            theme::register_builtin_themes(cx);
            theme::apply_theme(&ui_prefs, None, cx);
            cx.bind_keys(key_bindings());
            let (closing_core, closing_rt) = (core.clone(), handle.clone());
            cx.on_window_closed(move |cx, _| {
                shutdown(&closing_rt, &closing_core);
                cx.quit();
            })
            .detach();
            let bounds = Bounds::centered(None, size(px(960.), px(600.)), cx);
            let options = WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(bounds)),
                titlebar: Some(TitlebarOptions {
                    title: Some("FetchDeck".into()),
                    ..TitlebarOptions::default()
                }),
                ..WindowOptions::default()
            };
            if let Err(e) = gpui_kit::open_window(options, cx, |window, cx| {
                cx.new(|cx| {
                    Shell::new(
                        core,
                        handle,
                        &config,
                        remote,
                        token_path,
                        favicon_dir,
                        ui_prefs,
                        prefs_path,
                        window,
                        cx,
                    )
                })
            }) {
                tracing::error!("cannot open window: {e}");
                cx.quit();
                return;
            }
            if let Err(err) = ThemeRegistry::watch_dir(themes_dir, cx, |_| {}) {
                tracing::warn!(%err, "failed to watch custom themes directory");
            }
        });
    Ok(())
}

fn main() -> ExitCode {
    let env_token = std::env::var("FETCHDECK_TOKEN").ok();
    let mode = match parse_launch_mode(std::env::args().skip(1), env_token) {
        Ok(mode) => mode,
        Err(err) => {
            eprintln!("error: {err}\n{USAGE}");
            return ExitCode::from(2);
        }
    };
    if let Err(err) = run(mode) {
        eprintln!("fetchdeck error: {err}");
        return ExitCode::FAILURE;
    }
    ExitCode::SUCCESS
}

/// Table-context keys only, so text inputs keep their own Delete/Enter/copy/paste/arrow keys.
fn key_bindings() -> [KeyBinding; 20] {
    [
        KeyBinding::new("delete", RemoveSelected, Some(TABLE_CONTEXT)),
        KeyBinding::new("enter", ConfirmSelected, Some(TABLE_CONTEXT)),
        KeyBinding::new(COPY_KEY, CopySelectedUrls, Some(TABLE_CONTEXT)),
        KeyBinding::new(PASTE_KEY, PasteLinks, Some(TABLE_CONTEXT)),
        KeyBinding::new(SELECT_ALL_KEY, SelectAllRows, Some(TABLE_CONTEXT)),
        KeyBinding::new("shift-up", ShiftSelectUp, Some(TABLE_CONTEXT)),
        KeyBinding::new("shift-down", ShiftSelectDown, Some(TABLE_CONTEXT)),
        KeyBinding::new("shift-home", ShiftSelectFirst, Some(TABLE_CONTEXT)),
        KeyBinding::new("shift-end", ShiftSelectLast, Some(TABLE_CONTEXT)),
        KeyBinding::new("shift-pageup", ShiftSelectPageUp, Some(TABLE_CONTEXT)),
        KeyBinding::new("shift-pagedown", ShiftSelectPageDown, Some(TABLE_CONTEXT)),
        KeyBinding::new("ctrl-up", CursorUp, Some(TABLE_CONTEXT)),
        KeyBinding::new("ctrl-down", CursorDown, Some(TABLE_CONTEXT)),
        KeyBinding::new("space", ToggleSelected, Some(TABLE_CONTEXT)),
        KeyBinding::new("left", TreeCollapseOrParent, Some(TABLE_CONTEXT)),
        KeyBinding::new("right", TreeExpand, Some(TABLE_CONTEXT)),
        KeyBinding::new("alt-up", MovePackagesUp, Some(TABLE_CONTEXT)),
        KeyBinding::new("alt-down", MovePackagesDown, Some(TABLE_CONTEXT)),
        KeyBinding::new("alt-home", MovePackagesTop, Some(TABLE_CONTEXT)),
        KeyBinding::new("alt-end", MovePackagesBottom, Some(TABLE_CONTEXT)),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn key_bindings_parse() {
        // KeyBinding::new panics on a keystroke gpui cannot parse, which used to crash startup.
        assert_eq!(key_bindings().len(), 20);
    }

    #[test]
    fn parse_launch_mode_handles_local_remote_and_errors() {
        assert_eq!(
            parse_launch_mode(Vec::<String>::new(), None).expect("local mode"),
            LaunchMode::Local
        );
        assert_eq!(
            parse_launch_mode(
                ["--connect", "http://127.0.0.1:7313", "--token", "abc"],
                None
            )
            .expect("cli token"),
            LaunchMode::Remote {
                url: Url::parse("http://127.0.0.1:7313").expect("url"),
                token: "abc".to_owned(),
            }
        );
        assert_eq!(
            parse_launch_mode(
                ["--connect", "https://example.org/api"],
                Some("env-tok".to_owned())
            )
            .expect("env token"),
            LaunchMode::Remote {
                url: Url::parse("https://example.org/api").expect("url"),
                token: "env-tok".to_owned(),
            }
        );
        // Missing token fails.
        assert!(parse_launch_mode(["--connect", "http://127.0.0.1:7313"], None).is_err());
        assert!(
            parse_launch_mode(
                ["--connect", "http://127.0.0.1:7313"],
                Some("  ".to_owned())
            )
            .is_err()
        );
        // --token alone or bad URL or unknown arg fails.
        assert!(parse_launch_mode(["--token", "abc"], None).is_err());
        assert!(parse_launch_mode(["--connect", "ftp://example.org"], Some("t".into())).is_err());
        assert!(parse_launch_mode(["--unknown"], None).is_err());
    }
}
