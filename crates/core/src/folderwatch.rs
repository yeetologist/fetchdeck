//! Folder watch: polls a folder for link lists and containers (ADR-032).

use std::collections::{HashMap, HashSet};
use std::ffi::OsStr;
use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;

use tokio::sync::watch;

use crate::client::CoreClient;
use crate::storage::AppConfig;

const POLL_INTERVAL: Duration = Duration::from_secs(2);

/// The parts of `AppConfig` the watcher follows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct FolderWatchConfig {
    enabled: bool,
    dir: Option<String>,
}

impl FolderWatchConfig {
    pub(crate) fn from_config(config: &AppConfig) -> Self {
        Self {
            enabled: config.folder_watch_enabled,
            dir: config.folder_watch_dir.clone(),
        }
    }
}

/// Runs while `config` says the watch is enabled; a change takes effect on the next poll.
pub(crate) fn spawn(
    client: CoreClient,
    default_dir: PathBuf,
    mut config: watch::Receiver<FolderWatchConfig>,
) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let mut sizes: HashMap<PathBuf, u64> = HashMap::new();
        let mut active_dir: Option<PathBuf> = None;
        loop {
            let current = config.borrow_and_update().clone();
            if !current.enabled {
                sizes.clear();
                active_dir = None;
                if config.changed().await.is_err() {
                    return;
                }
                continue;
            }
            let folder = current
                .dir
                .as_deref()
                .map_or_else(|| default_dir.clone(), PathBuf::from);
            if active_dir.as_ref() != Some(&folder) {
                sizes.clear();
                active_dir = Some(folder.clone());
            }
            if let Err(err) = tokio::fs::create_dir_all(&folder).await {
                sizes.clear();
                tracing::warn!(
                    path = %folder.display(),
                    %err,
                    "folder watch could not create the watched folder"
                );
            } else {
                poll_folder(&client, &folder, &mut sizes).await;
            }
            tokio::select! {
                changed = config.changed() => {
                    if changed.is_err() {
                        return;
                    }
                }
                () = tokio::time::sleep(POLL_INTERVAL) => {}
            }
        }
    })
}

#[derive(Clone, Copy)]
enum Add {
    Text,
    Container,
}

async fn poll_folder(client: &CoreClient, folder: &Path, sizes: &mut HashMap<PathBuf, u64>) {
    let mut entries = match tokio::fs::read_dir(folder).await {
        Ok(entries) => entries,
        Err(err) => {
            sizes.clear();
            tracing::debug!(
                path = %folder.display(),
                %err,
                "folder watch could not read the watched folder"
            );
            return;
        }
    };
    let mut seen = HashSet::new();
    while let Ok(Some(entry)) = entries.next_entry().await {
        let path = entry.path();
        if !entry.file_type().await.is_ok_and(|kind| kind.is_file()) {
            continue;
        }
        let Some(extension) = path.extension().and_then(OsStr::to_str) else {
            continue;
        };
        let action = if extension.eq_ignore_ascii_case("txt") {
            Add::Text
        } else if ["dlc", "ccf", "rsdf"]
            .iter()
            .any(|candidate| extension.eq_ignore_ascii_case(candidate))
        {
            Add::Container
        } else {
            continue;
        };
        let Ok(size) = entry.metadata().await.map(|metadata| metadata.len()) else {
            continue;
        };
        seen.insert(path.clone());
        if sizes.get(&path) != Some(&size) {
            // shortcut: polls every 2 s, upgrade to OS file events if latency matters
            sizes.insert(path, size);
            continue;
        }
        sizes.remove(&path);
        process_file(client, &path, action, folder).await;
    }
    sizes.retain(|path, _| seen.contains(path));
}

async fn process_file(client: &CoreClient, path: &Path, action: Add, folder: &Path) {
    let result = match action {
        Add::Text => match tokio::fs::read(path).await {
            Ok(bytes) => {
                let text = String::from_utf8_lossy(&bytes).into_owned();
                client
                    .add_links(&text)
                    .await
                    .map(|_| ())
                    .map_err(|err| err.to_string())
            }
            Err(err) => Err(err.to_string()),
        },
        Add::Container => client
            .add_container(path)
            .await
            .map(|_| ())
            .map_err(|err| err.to_string()),
    };
    if let Err(err) = result {
        tracing::warn!(file = %path.display(), %err, "folder watch could not add a file");
        if let Err(move_err) = move_file(path, &folder.join("failed")).await {
            tracing::warn!(
                file = %path.display(),
                err = %move_err,
                "folder watch could not move a failed file"
            );
        }
        return;
    }
    if let Err(err) = move_file(path, &folder.join("added")).await {
        tracing::warn!(
            file = %path.display(),
            %err,
            "folder watch could not move a processed file"
        );
    }
}

async fn move_file(source: &Path, target_dir: &Path) -> io::Result<()> {
    tokio::fs::create_dir_all(target_dir).await?;
    let name = source
        .file_name()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "watched file has no name"))?;
    let target = unique_target(target_dir, name).await;
    tokio::fs::rename(source, &target).await
}

async fn unique_target(dir: &Path, name: &OsStr) -> PathBuf {
    let target = dir.join(name);
    if !exists(&target).await {
        return target;
    }
    let path = Path::new(name);
    let stem = path.file_stem().unwrap_or(name);
    let extension = path.extension();
    let mut suffix = 1u32;
    loop {
        let mut candidate = stem.to_os_string();
        candidate.push(format!(" ({suffix})"));
        if let Some(extension) = extension {
            candidate.push(".");
            candidate.push(extension);
        }
        let target = dir.join(candidate);
        if !exists(&target).await {
            return target;
        }
        suffix = suffix.saturating_add(1);
    }
}

async fn exists(path: &Path) -> bool {
    matches!(tokio::fs::try_exists(path).await, Ok(true))
}
