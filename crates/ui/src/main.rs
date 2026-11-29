//! `FetchDeck` desktop app (GPUI shell over the in-process core).

mod shell;
mod state;
mod tables;

use std::error::Error;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use fetchdeck_core::client::CoreClient;
use fetchdeck_core::storage::QueueStore;
use fetchdeck_plugin_rt::{HostConfig, QuickJsHost};
use gpui_kit::{AppContext, Bounds, TitlebarOptions, WindowBounds, WindowOptions, px, size};
use tokio::runtime::{Handle, Runtime};

use crate::shell::Shell;

const SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(3);

type BoxError = Box<dyn Error + Send + Sync>;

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
    let plugins = if plugin_dir.is_dir() {
        let host = Arc::new(QuickJsHost::new(plugin_dir, HostConfig::default()).await);
        drop(host.watch());
        Some(host)
    } else {
        None
    };
    let core = CoreClient::new(store, plugins).await?;
    let mut config = core.config().await;
    if let Some(dir) = state::first_run_download_dir(&config.default_download_dir, data) {
        config.default_download_dir = dir.display().to_string();
        core.update_config(config).await?;
    }
    drop(core.spawn_clipboard_monitor());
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

fn main() -> Result<(), BoxError> {
    let rt = Runtime::new()?;
    let core = rt.block_on(open_core(&data_dir()))?;
    let config = rt.block_on(core.config());
    let handle = rt.handle().clone();
    gpui_kit::application()
        .with_assets(gpui_kit::assets::Assets)
        .run(move |cx| {
            gpui_kit::init(cx);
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
                cx.new(|cx| Shell::new(core, handle, &config, window, cx))
            }) {
                tracing::error!("cannot open window: {e}");
                cx.quit();
            }
        });
    Ok(())
}
