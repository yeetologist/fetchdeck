//! Headless `FetchDeck` daemon (`fetchdeckd`) serving the authenticated HTTP/SSE API.

use std::error::Error;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

use fetchdeck_core::client::CoreClient;
use fetchdeck_core::storage::{AppConfig, QueueStore};
use fetchdeck_plugin_rt::{HostConfig, QuickJsHost};
use fetchdeck_server::{load_or_create_token, serve};

const DEFAULT_BIND: SocketAddr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 7313);
const SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(3);
const USAGE: &str = "Usage: fetchdeckd [--bind ADDR] [--data-dir DIR]";

type BoxError = Box<dyn Error + Send + Sync>;

#[derive(Debug, PartialEq, Eq)]
struct Args {
    bind: SocketAddr,
    data_dir: Option<PathBuf>,
}

fn parse_args<I, S>(args: I) -> Result<Args, String>
where
    I: IntoIterator<Item = S>,
    S: Into<String>,
{
    let mut bind = DEFAULT_BIND;
    let mut data_dir = None;
    let mut iter = args.into_iter().map(Into::into);
    while let Some(arg) = iter.next() {
        match arg.as_str() {
            "--bind" => {
                let raw = iter
                    .next()
                    .ok_or_else(|| "--bind requires a socket address".to_owned())?;
                bind = raw
                    .parse::<SocketAddr>()
                    .map_err(|err| format!("invalid --bind address '{raw}': {err}"))?;
            }
            "--data-dir" => {
                let raw = iter
                    .next()
                    .ok_or_else(|| "--data-dir requires a directory path".to_owned())?;
                if raw.is_empty() {
                    return Err("--data-dir must not be empty".to_owned());
                }
                data_dir = Some(PathBuf::from(raw));
            }
            other => return Err(format!("unknown argument: {other}")),
        }
    }
    Ok(Args { bind, data_dir })
}

fn default_data_dir() -> PathBuf {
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
    if config.default_download_dir == AppConfig::default().default_download_dir {
        let dir = dirs::download_dir().unwrap_or_else(|| data.join("downloads"));
        config.default_download_dir = dir.display().to_string();
        core.update_config(config).await?;
    }
    drop(core.spawn_plugin_updater());
    drop(core.spawn_folder_watch(data.join("folderwatch")));
    drop(core.spawn_scheduler());
    core.spawn_keep_awake();
    Ok(core)
}

async fn run(args: Args) -> Result<(), BoxError> {
    let data = args.data_dir.unwrap_or_else(default_data_dir);
    let core = open_core(&data).await?;
    if core.config().await.clicknload_enabled {
        tokio::spawn(fetchdeck_server::spawn_clicknload(core.clone()));
    }
    let (token, token_path) = load_or_create_token(&data)?;
    eprintln!(
        "fetchdeckd listening on {} (token file: {})",
        args.bind,
        token_path.display()
    );

    let server_result = tokio::select! {
        res = serve(core.clone(), args.bind, token) => Some(res),
        ctrl_c = tokio::signal::ctrl_c() => {
            if let Err(err) = ctrl_c {
                tracing::warn!(%err, "failed to listen for Ctrl-C");
            }
            None
        }
    };

    if tokio::time::timeout(SHUTDOWN_TIMEOUT, core.shutdown())
        .await
        .is_err()
    {
        tracing::warn!("core shutdown timed out");
    }

    if let Some(res) = server_result {
        res?;
    }
    Ok(())
}

#[tokio::main]
async fn main() -> ExitCode {
    let args = match parse_args(std::env::args().skip(1)) {
        Ok(args) => args,
        Err(err) => {
            eprintln!("error: {err}\n{USAGE}");
            return ExitCode::from(2);
        }
    };

    if let Err(err) = run(args).await {
        eprintln!("fetchdeckd error: {err}");
        return ExitCode::FAILURE;
    }
    ExitCode::SUCCESS
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_args_defaults_and_overrides() {
        let defaults = parse_args(Vec::<String>::new()).expect("default args");
        assert_eq!(defaults.bind, "127.0.0.1:7313".parse().expect("addr"));
        assert_eq!(defaults.data_dir, None);

        let custom = parse_args(["--bind", "0.0.0.0:9000", "--data-dir", "/var/lib/fetchdeck"])
            .expect("custom args");
        assert_eq!(custom.bind, "0.0.0.0:9000".parse().expect("addr"));
        assert_eq!(custom.data_dir, Some(PathBuf::from("/var/lib/fetchdeck")));

        assert!(parse_args(["--unknown"]).is_err());
        assert!(parse_args(["--bind"]).is_err());
        assert!(parse_args(["--bind", "not-an-addr"]).is_err());
        assert!(parse_args(["--data-dir"]).is_err());
    }
}
