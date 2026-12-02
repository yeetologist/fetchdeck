use std::env;
use std::fs;
use std::io::BufRead;
use std::path::Path;
use std::process::ExitCode;

use std::path::PathBuf;
use std::sync::Arc;

use fetchdeck_core::client::{CoreClient, CoreError, CoreEvent};
use fetchdeck_core::container::{ContainerKind, ccf, detect_kind_by_extension, rsdf};
use fetchdeck_core::extract::detect::group_archive_sets;
use fetchdeck_core::storage::{AccountView, DownloadStatus, QueueStore};
use fetchdeck_core::updater::{PluginChannel, update_plugins};
use fetchdeck_plugin_rt::{HostConfig, QuickJsHost};
use tokio::sync::broadcast::error::RecvError;

fn main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    match args.as_slice() {
        [cmd, path] if cmd == "decode-container" => run_decode(Path::new(path)),
        [cmd, rest @ ..] if cmd == "get" && !rest.is_empty() => run_get(rest),
        [cmd, sub] if cmd == "plugins" && sub == "update" => run_plugins_update(),
        [cmd, rest @ ..] if cmd == "accounts" && !rest.is_empty() => run_accounts(rest),
        _ => {
            eprintln!("Usage: fetchdeck-cli decode-container <path.ccf|path.rsdf>");
            eprintln!(
                "       fetchdeck-cli get [--dir <folder>] [--dlc-key-service <url>] [--deep] <url|container>..."
            );
            eprintln!("       fetchdeck-cli plugins update");
            eprintln!(
                "       fetchdeck-cli accounts list|add <hoster> <username>|remove <id>|enable <id>|disable <id>|recheck <id>"
            );
            ExitCode::from(2)
        }
    }
}

fn run_decode(path: &Path) -> ExitCode {
    let Some(kind) = detect_kind_by_extension(path) else {
        eprintln!("Unsupported container extension: {}", path.display());
        return ExitCode::FAILURE;
    };

    let result = match kind {
        ContainerKind::Ccf => fs::read(path)
            .map_err(|err| err.to_string())
            .and_then(|bytes| ccf::decode_ccf(&bytes).map_err(|err| err.to_string())),
        ContainerKind::Rsdf => fs::read_to_string(path)
            .map_err(|err| err.to_string())
            .and_then(|text| rsdf::decode_rsdf(&text).map_err(|err| err.to_string())),
        ContainerKind::Dlc => {
            Err("DLC decoding requires a configured DlcKeyResolver (see ADR-007)".to_owned())
        }
    };

    match result {
        Ok(doc) => match serde_json::to_string_pretty(&doc) {
            Ok(json) => {
                println!("{json}");
                ExitCode::SUCCESS
            }
            Err(err) => {
                eprintln!("JSON serialization error: {err}");
                ExitCode::FAILURE
            }
        },
        Err(err) => {
            eprintln!("Container decode error: {err}");
            ExitCode::FAILURE
        }
    }
}

/// Same data dir as the app and `fetchdeckd`.
fn data_dir() -> PathBuf {
    env::var_os("FETCHDECK_DATA_DIR")
        .map(PathBuf::from)
        .or_else(|| dirs::data_local_dir().map(|d| d.join("FetchDeck")))
        .unwrap_or_else(|| PathBuf::from("FetchDeck"))
}

/// Updates `<data>/plugins` from the signed channel once (ADR-029).
fn run_plugins_update() -> ExitCode {
    let result = tokio::runtime::Runtime::new()
        .map_err(|err| err.to_string())
        .and_then(|runtime| {
            runtime.block_on(async {
                let channel = PluginChannel::production().map_err(|err| err.to_string())?;
                update_plugins(
                    &reqwest::Client::new(),
                    &channel,
                    &data_dir().join("plugins"),
                )
                .await
                .map_err(|err| err.to_string())
            })
        });
    match result {
        Ok(report) => {
            println!("{}", report.summary());
            for (label, names) in [
                ("installed", &report.installed),
                ("updated", &report.updated),
                ("removed", &report.removed),
                ("skipped", &report.skipped),
            ] {
                for name in names {
                    println!("{label:<9} {name}");
                }
            }
            ExitCode::SUCCESS
        }
        Err(err) => {
            eprintln!("error: {err}");
            ExitCode::FAILURE
        }
    }
}

/// Local account management on the same data dir; `add` reads the password from stdin (ADR-030).
// shortcut: opens the database directly (startup recovery included), so run it while the app and daemon are stopped; add `--connect` if users need it live.
fn run_accounts(args: &[String]) -> ExitCode {
    let result = tokio::runtime::Runtime::new()
        .map_err(|err| err.to_string())
        .and_then(|runtime| runtime.block_on(accounts(args)));
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("error: {err}");
            ExitCode::FAILURE
        }
    }
}

async fn accounts(args: &[String]) -> Result<(), String> {
    let data = data_dir();
    let plugin_dir = data.join("plugins");
    tokio::fs::create_dir_all(&plugin_dir)
        .await
        .map_err(|err| err.to_string())?;
    let store = QueueStore::open_local(&data.join("fetchdeck.db"))
        .await
        .map_err(|err| err.to_string())?;
    let host_config = HostConfig {
        manifest_cache_path: Some(data.join("plugin-manifest-cache.json")),
        ..HostConfig::default()
    };
    let host = Arc::new(QuickJsHost::new(plugin_dir, host_config).await);
    let core = CoreClient::new(store, Some(host))
        .await
        .map_err(|err| err.to_string())?;
    let err = |e: CoreError| e.to_string();
    match args {
        [sub] if sub == "list" => {
            for account in core.accounts().await.map_err(err)? {
                println!("{}", account_line(&account));
            }
        }
        [sub, hoster, username] if sub == "add" => {
            let mut password = String::new();
            std::io::stdin()
                .lock()
                .read_line(&mut password)
                .map_err(|e| e.to_string())?;
            let password = password.trim_end_matches(['\r', '\n']);
            if password.is_empty() {
                return Err("expected the password on the first line of stdin".to_owned());
            }
            let account = core
                .add_account(hoster, username, password)
                .await
                .map_err(err)?;
            println!("{}", account_line(&account));
        }
        [sub, id] if sub == "remove" => core.remove_account(id).await.map_err(err)?,
        [sub, id] if sub == "enable" || sub == "disable" => core
            .set_account_enabled(id, sub == "enable")
            .await
            .map_err(err)?,
        [sub, id] if sub == "recheck" => {
            println!(
                "{}",
                account_line(&core.recheck_account(id).await.map_err(err)?)
            );
        }
        _ => return Err(format!("unknown accounts command: {}", args.join(" "))),
    }
    Ok(())
}

fn account_line(a: &AccountView) -> String {
    let opt = |v: Option<String>| v.unwrap_or_else(|| "-".to_owned());
    format!(
        "{} {} {} {} {} premium={} expires={} traffic={} error={}",
        a.id,
        a.hoster,
        a.username,
        if a.enabled { "enabled" } else { "disabled" },
        a.status.as_str(),
        opt(a.premium.map(|p| p.to_string())),
        opt(a.expires_at.map(|t| t.to_string())),
        opt(a.traffic_left_bytes.map(|t| t.to_string())),
        opt(a.last_error.clone()),
    )
}

struct GetArgs<'a> {
    dir: PathBuf,
    dlc_key_service: Option<String>,
    deep: bool,
    inputs: &'a [String],
}

fn parse_get_args(args: &[String]) -> Result<GetArgs<'_>, String> {
    let mut dir = PathBuf::from("downloads");
    let mut dlc_key_service = None;
    let mut deep = false;
    let mut idx = 0;
    while idx < args.len() {
        match args[idx].as_str() {
            "--dir" => {
                let value = args
                    .get(idx + 1)
                    .ok_or_else(|| "missing value for --dir".to_owned())?;
                dir = PathBuf::from(value);
                idx += 2;
            }
            "--dlc-key-service" => {
                let value = args
                    .get(idx + 1)
                    .ok_or_else(|| "missing value for --dlc-key-service".to_owned())?;
                dlc_key_service = Some(value.clone());
                idx += 2;
            }
            "--deep" => {
                deep = true;
                idx += 1;
            }
            _ => break,
        }
    }
    let inputs = &args[idx..];
    if inputs.is_empty() {
        return Err("at least one URL or container path is required".to_owned());
    }
    Ok(GetArgs {
        dir,
        dlc_key_service,
        deep,
        inputs,
    })
}

/// Adds every URL / container, downloads everything and waits for auto-extraction.
fn run_get(args: &[String]) -> ExitCode {
    let parsed = match parse_get_args(args) {
        Ok(parsed) => parsed,
        Err(err) => {
            eprintln!("error: {err}");
            return ExitCode::from(2);
        }
    };
    let runtime = match tokio::runtime::Runtime::new() {
        Ok(runtime) => runtime,
        Err(err) => {
            eprintln!("cannot start async runtime: {err}");
            return ExitCode::FAILURE;
        }
    };
    match runtime.block_on(get(
        parsed.dir,
        parsed.dlc_key_service,
        parsed.deep,
        parsed.inputs,
    )) {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::FAILURE,
        Err(err) => {
            eprintln!("error: {err}");
            ExitCode::FAILURE
        }
    }
}

async fn get(
    dir: PathBuf,
    dlc_key_service: Option<String>,
    deep: bool,
    inputs: &[String],
) -> Result<bool, CoreError> {
    let store = QueueStore::open_in_memory().await?;
    let core = CoreClient::new(store, None).await?;
    let mut config = core.config().await;
    config.default_download_dir = dir.display().to_string();
    config.clipboard_monitor_enabled = false;
    config.dlc_key_service_url = dlc_key_service;
    core.update_config(config).await?;
    let mut events = core.subscribe();
    for input in inputs {
        if Path::new(input).is_file() {
            core.add_container(Path::new(input)).await?;
        } else {
            core.add_links_with_options(input, deep).await?;
        }
    }
    core.confirm_all().await?;
    let snapshot = core.downloads().await?;
    let total = snapshot.iter().map(|p| p.items.len()).sum::<usize>();
    if total == 0 {
        return Ok(false);
    }
    // Track expected archive extractions per package; a failed item cancels extraction for its package.
    let mut package_archives: std::collections::HashMap<String, usize> = snapshot
        .iter()
        .map(|p| {
            let names: Vec<&str> = p.items.iter().map(|i| i.filename.as_str()).collect();
            (p.package.id.clone(), group_archive_sets(&names).len())
        })
        .collect();
    let item_package: std::collections::HashMap<String, String> = snapshot
        .iter()
        .flat_map(|p| p.items.iter().map(|i| (i.id.clone(), p.package.id.clone())))
        .collect();
    let mut pending_archives: usize = package_archives.values().sum();
    let (mut finished, mut ok) = (0usize, true);
    // Completed / Skipped is reported again after extraction restores the status; count once.
    let mut seen = std::collections::HashSet::new();
    core.start_all().await?;
    while finished < total || pending_archives > 0 {
        match events.recv().await {
            Ok(CoreEvent::ItemState {
                item_id,
                status,
                error,
            }) => match status {
                DownloadStatus::Completed | DownloadStatus::Skipped
                    if seen.insert(item_id.clone()) =>
                {
                    finished += 1;
                    println!("done    {item_id}");
                }
                DownloadStatus::Failed if seen.insert(item_id.clone()) => {
                    finished += 1;
                    ok = false;
                    if let Some(pkg_id) = item_package.get(&item_id)
                        && let Some(cancelled) = package_archives.remove(pkg_id)
                    {
                        pending_archives = pending_archives.saturating_sub(cancelled);
                    }
                    println!("failed  {item_id}: {}", error.unwrap_or_default());
                }
                _ => {}
            },
            Ok(CoreEvent::PackageExtracted {
                package_id,
                archive,
                result,
            }) => {
                if let Some(left) = package_archives.get_mut(&package_id)
                    && *left > 0
                {
                    *left -= 1;
                    pending_archives = pending_archives.saturating_sub(1);
                }
                match result {
                    Ok(report) => println!("extract {archive} -> {}", report.dest.display()),
                    Err(err) => {
                        ok = false;
                        println!("extract {archive} failed: {err}");
                    }
                }
            }
            Ok(CoreEvent::Stats { speed, active }) => eprintln!("  {active} active, {speed} B/s"),
            Ok(_) | Err(RecvError::Lagged(_)) => {}
            Err(RecvError::Closed) => break,
        }
    }
    Ok(ok)
}
