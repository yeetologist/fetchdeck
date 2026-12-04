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
    CancelActiveCrawl, ClearOrRemoveFinished, ConfirmAndStartSelected, ConfirmSelected,
    CopySelectedUrls, CursorDown, CursorUp, FocusSearch, MovePackagesBottom, MovePackagesDown,
    MovePackagesTop, MovePackagesUp, OpenAddLinks, OpenContainer, OpenSelectedFolder, PasteLinks,
    PasteLinksDeep, PauseAllDownloads, RemoveSelected, RenameSelected, SelectAllRows, Shell,
    ShiftSelectDown, ShiftSelectFirst, ShiftSelectLast, ShiftSelectPageDown, ShiftSelectPageUp,
    ShiftSelectUp, ShowShortcuts, StartAllDownloads, SwitchToAccounts, SwitchToDownloads,
    SwitchToLinkGrabber, SwitchToSettings, ToggleClipboardMonitor, TogglePropertiesPanel,
    ToggleSelected, ToggleViewsSidebar, TreeCollapseOrParent, TreeExpand,
};

const TABLE_CONTEXT: &str = "DataTable";
const WINDOW_CONTEXT: &str = "!Dialog";
const NON_INPUT_CONTEXT: &str = "!Input && !Dialog";
const CANCEL_CRAWL_CONTEXT: &str = "!Input && !Dialog && !PopupMenu";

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
const PASTE_DEEP_KEY: &str = if cfg!(target_os = "macos") {
    "cmd-shift-v"
} else {
    "ctrl-shift-v"
};
const SELECT_ALL_KEY: &str = if cfg!(target_os = "macos") {
    "cmd-a"
} else {
    "ctrl-a"
};
const ADD_LINKS_KEY: &str = if cfg!(target_os = "macos") {
    "cmd-l"
} else {
    "ctrl-l"
};
const OPEN_CONTAINER_KEY: &str = if cfg!(target_os = "macos") {
    "cmd-o"
} else {
    "ctrl-o"
};
const OPEN_FOLDER_KEY: &str = if cfg!(target_os = "macos") {
    "cmd-shift-o"
} else {
    "ctrl-shift-o"
};
const START_ALL_KEY: &str = if cfg!(target_os = "macos") {
    "cmd-s"
} else {
    "ctrl-s"
};
const PAUSE_ALL_KEY: &str = if cfg!(target_os = "macos") {
    "cmd-p"
} else {
    "ctrl-p"
};
const CONFIRM_AND_START_KEY: &str = if cfg!(target_os = "macos") {
    "cmd-enter"
} else {
    "ctrl-enter"
};
const CLEAR_OR_REMOVE_FINISHED_KEY: &str = if cfg!(target_os = "macos") {
    "cmd-shift-delete"
} else {
    "ctrl-shift-delete"
};
const TAB_DOWNLOADS_KEY: &str = if cfg!(target_os = "macos") {
    "cmd-1"
} else {
    "ctrl-1"
};
const TAB_GRABBER_KEY: &str = if cfg!(target_os = "macos") {
    "cmd-2"
} else {
    "ctrl-2"
};
const TAB_ACCOUNTS_KEY: &str = if cfg!(target_os = "macos") {
    "cmd-3"
} else {
    "ctrl-3"
};
const TAB_SETTINGS_KEY: &str = if cfg!(target_os = "macos") {
    "cmd-4"
} else {
    "ctrl-4"
};
const SETTINGS_COMMA_KEY: &str = if cfg!(target_os = "macos") {
    "cmd-,"
} else {
    "ctrl-,"
};
const CLIPBOARD_MONITOR_KEY: &str = if cfg!(target_os = "macos") {
    "cmd-m"
} else {
    "ctrl-m"
};
const SEARCH_KEY: &str = if cfg!(target_os = "macos") {
    "cmd-f"
} else {
    "ctrl-f"
};
const VIEWS_SIDEBAR_KEY: &str = if cfg!(target_os = "macos") {
    "cmd-b"
} else {
    "ctrl-b"
};
const SHORTCUTS_SLASH_KEY: &str = if cfg!(target_os = "macos") {
    "cmd-/"
} else {
    "ctrl-/"
};
const SHORTCUTS_QUESTION_KEY: &str = if cfg!(target_os = "macos") {
    "cmd-shift-/"
} else {
    "ctrl-shift-/"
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
            let _rt = rt.enter();
            drop(core.spawn_clipboard_monitor());
            (core, true, None, Some(data.join("favicons")))
        }
    };
    let config = rt.block_on(core.config());
    if config.clicknload_enabled {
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

fn key_bindings() -> [KeyBinding; 42] {
    [
        KeyBinding::new("delete", RemoveSelected, Some(TABLE_CONTEXT)),
        KeyBinding::new("enter", ConfirmSelected, Some(TABLE_CONTEXT)),
        KeyBinding::new(
            CONFIRM_AND_START_KEY,
            ConfirmAndStartSelected,
            Some(TABLE_CONTEXT),
        ),
        KeyBinding::new(COPY_KEY, CopySelectedUrls, Some(TABLE_CONTEXT)),
        KeyBinding::new(SELECT_ALL_KEY, SelectAllRows, Some(TABLE_CONTEXT)),
        KeyBinding::new("f2", RenameSelected, Some(TABLE_CONTEXT)),
        KeyBinding::new(OPEN_FOLDER_KEY, OpenSelectedFolder, Some(TABLE_CONTEXT)),
        KeyBinding::new(
            CLEAR_OR_REMOVE_FINISHED_KEY,
            ClearOrRemoveFinished,
            Some(TABLE_CONTEXT),
        ),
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
        KeyBinding::new(PASTE_KEY, PasteLinks, Some(NON_INPUT_CONTEXT)),
        KeyBinding::new(PASTE_DEEP_KEY, PasteLinksDeep, Some(NON_INPUT_CONTEXT)),
        KeyBinding::new(ADD_LINKS_KEY, OpenAddLinks, Some(WINDOW_CONTEXT)),
        KeyBinding::new(OPEN_CONTAINER_KEY, OpenContainer, Some(WINDOW_CONTEXT)),
        KeyBinding::new(START_ALL_KEY, StartAllDownloads, Some(WINDOW_CONTEXT)),
        KeyBinding::new(PAUSE_ALL_KEY, PauseAllDownloads, Some(WINDOW_CONTEXT)),
        KeyBinding::new(TAB_DOWNLOADS_KEY, SwitchToDownloads, Some(WINDOW_CONTEXT)),
        KeyBinding::new(TAB_GRABBER_KEY, SwitchToLinkGrabber, Some(WINDOW_CONTEXT)),
        KeyBinding::new(TAB_ACCOUNTS_KEY, SwitchToAccounts, Some(WINDOW_CONTEXT)),
        KeyBinding::new(TAB_SETTINGS_KEY, SwitchToSettings, Some(WINDOW_CONTEXT)),
        KeyBinding::new(SETTINGS_COMMA_KEY, SwitchToSettings, Some(WINDOW_CONTEXT)),
        KeyBinding::new(
            CLIPBOARD_MONITOR_KEY,
            ToggleClipboardMonitor,
            Some(WINDOW_CONTEXT),
        ),
        KeyBinding::new(VIEWS_SIDEBAR_KEY, ToggleViewsSidebar, Some(WINDOW_CONTEXT)),
        KeyBinding::new("alt-enter", TogglePropertiesPanel, Some(WINDOW_CONTEXT)),
        KeyBinding::new("f1", ShowShortcuts, Some(WINDOW_CONTEXT)),
        KeyBinding::new(SEARCH_KEY, FocusSearch, Some(WINDOW_CONTEXT)),
        KeyBinding::new(SHORTCUTS_SLASH_KEY, ShowShortcuts, Some(WINDOW_CONTEXT)),
        KeyBinding::new(SHORTCUTS_QUESTION_KEY, ShowShortcuts, Some(WINDOW_CONTEXT)),
        KeyBinding::new("escape", CancelActiveCrawl, Some(CANCEL_CRAWL_CONTEXT)),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn key_bindings_parse() {
        assert_eq!(key_bindings().len(), 42);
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
        assert!(parse_launch_mode(["--connect", "http://127.0.0.1:7313"], None).is_err());
        assert!(
            parse_launch_mode(
                ["--connect", "http://127.0.0.1:7313"],
                Some("  ".to_owned())
            )
            .is_err()
        );
        assert!(parse_launch_mode(["--token", "abc"], None).is_err());
        assert!(parse_launch_mode(["--connect", "ftp://example.org"], Some("t".into())).is_err());
        assert!(parse_launch_mode(["--unknown"], None).is_err());
    }
}
