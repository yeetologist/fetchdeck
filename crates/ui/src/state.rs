//! UI-free view-model for the shell, so it can be unit-tested without a window.

use std::path::{Path, PathBuf};

use fetchdeck_core::client::{CoreEvent, PackageSnapshot};
use fetchdeck_core::storage::{AppConfig, DownloadStatus, StagedLinkRecord};

pub const TABS: [&str; 3] = ["Downloads", "LinkGrabber", "Settings"];
pub const LINKGRABBER_TAB: usize = 1;
pub const SPEED_PRESETS: [Option<u64>; 5] = [
    None,
    Some(512 * 1024),
    Some(1024 * 1024),
    Some(5 * 1024 * 1024),
    Some(10 * 1024 * 1024),
];

/// What the shell must do after an event.
#[derive(Debug, PartialEq, Eq)]
pub enum Update {
    Nothing,
    Redraw,
    Refresh,
}

#[derive(Debug, Default)]
pub struct ShellState {
    pub tab: usize,
    pub speed: u64,
    pub active: usize,
    pub last_error: Option<String>,
    pub clipboard_monitor: bool,
    pub speed_limit: Option<u64>,
    pub downloads: String,
    pub grabber: String,
    pub settings: String,
}

impl ShellState {
    pub fn apply(&mut self, event: &CoreEvent) -> Update {
        match event {
            CoreEvent::ItemProgress { .. } => Update::Nothing,
            CoreEvent::Stats { speed, active } => {
                self.speed = *speed;
                self.active = *active;
                Update::Redraw
            }
            CoreEvent::ItemState { error, .. } => {
                if let Some(error) = error {
                    self.last_error = Some(error.clone());
                }
                Update::Refresh
            }
            CoreEvent::PackageExtracted {
                archive, result, ..
            } => {
                if let Err(error) = result {
                    self.last_error = Some(format!("{archive}: {error}"));
                }
                Update::Refresh
            }
            CoreEvent::LinkGrabberChanged | CoreEvent::DownloadsChanged => Update::Refresh,
        }
    }

    pub fn load(
        &mut self,
        downloads: &[PackageSnapshot],
        staged: &[StagedLinkRecord],
        config: &AppConfig,
    ) {
        let items = downloads.iter().map(|p| p.items.len()).sum::<usize>();
        let done = downloads
            .iter()
            .flat_map(|p| &p.items)
            .filter(|i| i.status == DownloadStatus::Completed)
            .count();
        self.downloads = format!(
            "{} packages, {items} links ({done} completed)",
            downloads.len()
        );
        let mut packages: Vec<&str> = staged.iter().map(|s| s.package_name.as_str()).collect();
        packages.sort_unstable();
        packages.dedup();
        self.grabber = format!("{} links in {} packages", staged.len(), packages.len());
        self.settings = format!(
            "Download folder: {} · max {} concurrent downloads",
            config.default_download_dir, config.max_concurrent_downloads
        );
        self.clipboard_monitor = config.clipboard_monitor_enabled;
        self.speed_limit = config.speed_limit_bytes_per_sec;
    }
}

pub fn format_rate(bytes_per_sec: u64) -> String {
    const KIB: u64 = 1024;
    const MIB: u64 = KIB * KIB;
    if bytes_per_sec >= MIB {
        let tenths = bytes_per_sec * 10 / MIB;
        format!("{}.{} MiB/s", tenths / 10, tenths % 10)
    } else if bytes_per_sec >= KIB {
        format!("{} KiB/s", bytes_per_sec / KIB)
    } else {
        format!("{bytes_per_sec} B/s")
    }
}

pub fn limit_label(limit: Option<u64>) -> String {
    limit.map_or_else(|| "Unlimited".to_owned(), format_rate)
}

/// The saved limit when no preset matches it (shown as-is, never rewritten).
pub fn custom_limit(limit: Option<u64>) -> Option<String> {
    (!SPEED_PRESETS.contains(&limit)).then(|| format!("{} (custom)", limit_label(limit)))
}

/// First run = the core's relative default folder is still saved.
pub fn first_run_download_dir(saved: &str, data_dir: &Path) -> Option<PathBuf> {
    (saved == AppConfig::default().default_download_dir)
        .then(|| dirs::download_dir().unwrap_or_else(|| data_dir.join("downloads")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stats_redraw_and_errors_stick_until_replaced() {
        let mut state = ShellState::default();
        let tick = CoreEvent::Stats {
            speed: 2048,
            active: 2,
        };
        assert_eq!(state.apply(&tick), Update::Redraw);
        assert_eq!((state.speed, state.active), (2048, 2));

        let failed = CoreEvent::ItemState {
            item_id: "a".into(),
            status: DownloadStatus::Failed,
            error: Some("HTTP 404".into()),
        };
        assert_eq!(state.apply(&failed), Update::Refresh);
        let ok = CoreEvent::ItemState {
            item_id: "b".into(),
            status: DownloadStatus::Completed,
            error: None,
        };
        state.apply(&ok);
        assert_eq!(state.last_error.as_deref(), Some("HTTP 404"));
    }

    #[test]
    fn progress_is_ignored_and_changes_refresh() {
        let mut state = ShellState::default();
        let progress = CoreEvent::ItemProgress {
            item_id: "a".into(),
            done: 1,
            total: None,
            speed: 1,
        };
        assert_eq!(state.apply(&progress), Update::Nothing);
        assert_eq!(state.apply(&CoreEvent::DownloadsChanged), Update::Refresh);
        assert_eq!(state.apply(&CoreEvent::LinkGrabberChanged), Update::Refresh);
    }

    #[test]
    fn rates_and_custom_limits() {
        assert_eq!(format_rate(512), "512 B/s");
        assert_eq!(format_rate(512 * 1024), "512 KiB/s");
        assert_eq!(format_rate(3 * 1024 * 1024), "3.0 MiB/s");
        assert_eq!(limit_label(None), "Unlimited");
        assert_eq!(custom_limit(Some(1024 * 1024)), None);
        assert_eq!(custom_limit(None), None);
        assert_eq!(
            custom_limit(Some(3 * 1024 * 1024)).as_deref(),
            Some("3.0 MiB/s (custom)")
        );
    }

    #[test]
    fn first_run_replaces_only_the_relative_default() {
        let data = Path::new("data");
        assert!(first_run_download_dir("downloads", data).is_some());
        assert_eq!(first_run_download_dir("D:/Media", data), None);
    }
}
