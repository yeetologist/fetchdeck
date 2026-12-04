use std::collections::{HashMap, HashSet};
use std::net::SocketAddr;
use std::path::{Path, PathBuf};

use fetchdeck_core::client::{
    CaptchaChallenge, CaptchaRequest, CoreEvent, CrawlerStatus, PackageSnapshot, PropertiesUpdate,
};
use fetchdeck_core::engine::byte_map::ByteRangeSnapshot;
use fetchdeck_core::hosterrules::{format_hoster_rules, parse_hoster_rules};
use fetchdeck_core::linkgrabber::Availability;
use fetchdeck_core::linkgrabber::naming::FileType;
use fetchdeck_core::linkgrabber::service::CrawlPhase;
use fetchdeck_core::proxy::{format_proxy_rules, parse_proxy_rules};
use fetchdeck_core::scheduler::{format_schedule, parse_schedule};
use fetchdeck_core::storage::{
    AccountView, AppConfig, CollisionPolicy, DownloadStatus, StagedLinkRecord,
};
use fetchdeck_core::updater::AppRelease;

pub const TABS: [&str; 4] = ["Downloads", "LinkGrabber", "Accounts", "Settings"];
pub const LINKGRABBER_TAB: usize = 1;
pub const ACCOUNTS_TAB: usize = 2;
pub const DEFAULT_API_BIND: &str = "127.0.0.1:7313";
pub const SPEED_PRESETS: [Option<u64>; 5] = [
    None,
    Some(512 * 1024),
    Some(1024 * 1024),
    Some(5 * 1024 * 1024),
    Some(10 * 1024 * 1024),
];
pub const CONTAINER_EXTENSIONS: [&str; 3] = ["dlc", "ccf", "rsdf"];
pub const DOWNLOAD_COLUMNS: [&str; 10] = [
    "Name", "Host", "Size", "Progress", "Speed", "Status", "ETA", "Loaded", "Priority", "Added",
];
pub const GRABBER_COLUMNS: [&str; 7] = [
    "Name", "Host", "Size", "Online", "Folder", "Priority", "Added",
];
pub const ACCOUNT_COLUMNS: [&str; 8] = [
    "Hoster",
    "Username",
    "Enabled",
    "Status",
    "Premium",
    "Expiry",
    "Traffic Left",
    "Last Error",
];
pub const PROGRESS_COL: usize = 3;
pub const COLLISION_POLICIES: [CollisionPolicy; 3] = [
    CollisionPolicy::AutoRename,
    CollisionPolicy::Skip,
    CollisionPolicy::Overwrite,
];
pub const AUTO_EXTRACT_CHOICES: [Option<bool>; 3] = [None, Some(true), Some(false)];

#[derive(Debug, PartialEq, Eq)]
pub enum Update {
    Redraw,
    Rows,
    Refresh,
}

#[derive(Debug, Default)]
pub struct ShellState {
    pub tab: usize,
    pub speed: u64,
    pub active: usize,
    pub last_error: Option<String>,
    pub clipboard_monitor: bool,
    pub plugin_auto_update: bool,
    pub speed_limit: Option<u64>,
    pub remote: bool,
    pub captchas: Vec<CaptchaRequest>,
    pub crawler: CrawlerStatus,
    pub release: Option<AppRelease>,
    pub views: GrabberViews,
}

impl ShellState {
    pub fn apply(&mut self, event: &CoreEvent) -> Update {
        match event {
            CoreEvent::ItemProgress { .. } => Update::Rows,
            CoreEvent::Stats { speed, active } => {
                self.speed = *speed;
                self.active = *active;
                Update::Redraw
            }
            CoreEvent::CrawlerStatus(status) => {
                self.crawler = status.clone();
                Update::Redraw
            }
            CoreEvent::ItemState { status, error, .. } => {
                if let Some(error) = error {
                    self.last_error = Some(error.clone());
                }
                if matches!(status, DownloadStatus::Completed | DownloadStatus::Skipped) {
                    Update::Refresh
                } else {
                    Update::Rows
                }
            }
            CoreEvent::PackageExtracted {
                archive, result, ..
            } => {
                if let Err(error) = result {
                    self.last_error = Some(format!("{archive}: {error}"));
                }
                Update::Refresh
            }
            CoreEvent::LinkGrabberChanged
            | CoreEvent::DownloadsChanged
            | CoreEvent::AccountsChanged
            | CoreEvent::CaptchaChanged
            | CoreEvent::Resync => Update::Refresh,
        }
    }

    pub fn load(&mut self, config: &AppConfig) {
        self.clipboard_monitor = config.clipboard_monitor_enabled;
        self.plugin_auto_update = config.plugin_auto_update;
        self.speed_limit = config.speed_limit_bytes_per_sec;
    }
}

#[must_use]
pub fn crawler_label(status: &CrawlerStatus) -> Option<String> {
    if !status.is_busy() {
        return None;
    }
    let mut text = match (status.phase, status.total) {
        (Some(CrawlPhase::Decoding), _) => "Crawling: decoding container…".to_owned(),
        (Some(CrawlPhase::Expanding), total) if total > 0 => {
            format!("Crawling: expanding {}/{total}…", status.done)
        }
        (Some(CrawlPhase::Expanding), _) => "Crawling: expanding…".to_owned(),
        (Some(CrawlPhase::Checking), total) if total > 0 => {
            format!("Crawling: checking {}/{total}…", status.done)
        }
        (Some(CrawlPhase::Checking), _) => "Crawling: checking…".to_owned(),
        (None, _) => "Crawling…".to_owned(),
    };
    if status.queued > 0 {
        use std::fmt::Write;
        let _ = write!(text, " (+{} queued)", status.queued);
    }
    Some(text)
}

#[must_use]
pub fn tab_labels(status: &CrawlerStatus) -> [&'static str; 4] {
    let mut tabs = TABS;
    if status.is_busy() {
        tabs[LINKGRABBER_TAB] = "LinkGrabber · Crawling";
    }
    tabs
}

#[derive(Debug, Clone, Default)]
pub struct ItemRow {
    pub id: String,
    pub name: String,
    pub host: String,
    pub size: Option<u64>,
    pub done: u64,
    pub speed: u64,
    pub status: Option<DownloadStatus>,
    pub online: Availability,
    pub folder: String,
    pub url: String,
    pub auto_extract: Option<bool>,
    pub priority: i8,
    pub created_at: i64,
}

impl ItemRow {
    fn completed(&self) -> bool {
        self.status == Some(DownloadStatus::Completed)
    }

    fn progress(&self) -> Option<f32> {
        if self.completed() {
            return Some(1.0);
        }
        self.size.map(|size| ratio(self.done, size))
    }

    fn loaded(&self) -> u64 {
        if self.completed() {
            self.size.unwrap_or(self.done)
        } else {
            self.done
        }
    }

    fn eta(&self) -> Option<u64> {
        if self.completed() {
            return None;
        }
        eta_secs(self.size?.saturating_sub(self.done), self.speed)
    }
}

#[derive(Debug, Clone, Default)]
pub struct Group {
    pub key: String,
    pub name: String,
    pub folder: String,
    pub passwords: Vec<String>,
    pub items: Vec<ItemRow>,
    pub created_at: i64,
}

impl Group {
    fn shared_auto_extract(&self) -> Option<bool> {
        let first = self.items.first()?.auto_extract;
        if self.items.iter().all(|i| i.auto_extract == first) {
            first
        } else {
            None
        }
    }

    #[must_use]
    pub fn unique_hosts(&self) -> Vec<String> {
        let mut out = Vec::new();
        for item in &self.items {
            if !item.host.is_empty() && !out.contains(&item.host) {
                out.push(item.host.clone());
            }
        }
        out
    }

    #[must_use]
    pub fn availability_counts(&self) -> (usize, usize, usize) {
        let mut online = 0usize;
        let mut offline = 0usize;
        for item in &self.items {
            match item.online {
                Availability::Online => online += 1,
                Availability::Offline { .. } => offline += 1,
                Availability::Unknown => {}
            }
        }
        (online, offline, self.items.len())
    }
    fn size(&self) -> Option<u64> {
        self.items.iter().map(|i| i.size).sum()
    }

    fn size_label(&self) -> String {
        let count = format!("[{}]", self.items.len());
        self.size()
            .map_or_else(|| count.clone(), |b| format!("{count} {}", format_bytes(b)))
    }

    fn progress(&self) -> Option<f32> {
        if self.items.iter().all(ItemRow::completed) {
            return Some(1.0);
        }
        Some(ratio(self.loaded(), self.size()?))
    }

    fn loaded(&self) -> u64 {
        self.items.iter().map(ItemRow::loaded).sum()
    }

    fn speed(&self) -> u64 {
        self.items.iter().map(|i| i.speed).sum()
    }

    fn eta(&self) -> Option<u64> {
        if self.items.iter().all(ItemRow::completed) {
            return None;
        }
        eta_secs(self.size()?.saturating_sub(self.loaded()), self.speed())
    }

    fn max_priority(&self) -> i8 {
        self.items.iter().map(|i| i.priority).max().unwrap_or(0)
    }
}

fn eta_secs(remaining: u64, speed: u64) -> Option<u64> {
    (speed > 0).then(|| remaining / speed)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Row {
    Package(usize),
    Item(usize, usize),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SortDir {
    Asc,
    Desc,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SortSpec {
    pub col: usize,
    pub dir: SortDir,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum RowKey {
    Package(String),
    Item(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MoveTarget {
    Up,
    Down,
    Home,
    End,
    PageUp(usize),
    PageDown(usize),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reorder {
    Up,
    Down,
    Top,
    Bottom,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct OverviewStats {
    pub selected: bool,
    pub packages: usize,
    pub links: usize,
    pub hosters: usize,
    pub total_bytes: u64,
    pub unknown_size_links: usize,
    pub loaded_bytes: u64,
    pub remaining_bytes: u64,
    pub speed: u64,
    pub eta: Option<u64>,
    pub online: usize,
    pub offline: usize,
    pub unknown_status: usize,
}

impl OverviewStats {
    #[must_use]
    pub fn total_bytes_label(&self) -> String {
        format_overview_bytes(self.total_bytes, self.links, self.unknown_size_links)
    }

    #[must_use]
    pub fn loaded_bytes_label(&self) -> String {
        format_bytes(self.loaded_bytes)
    }

    #[must_use]
    pub fn remaining_bytes_label(&self) -> String {
        format_overview_bytes(self.remaining_bytes, self.links, self.unknown_size_links)
    }

    #[must_use]
    pub fn speed_label(&self) -> String {
        format_rate(self.speed)
    }

    #[must_use]
    pub fn eta_label(&self) -> String {
        self.eta.map_or_else(|| "—".to_owned(), format_eta)
    }
}

fn format_overview_bytes(bytes: u64, links: usize, unknown_size_links: usize) -> String {
    if links == 0 {
        format_bytes(0)
    } else if unknown_size_links == links {
        "—".to_owned()
    } else if unknown_size_links > 0 {
        format!("~{}", format_bytes(bytes))
    } else {
        format_bytes(bytes)
    }
}

fn filter_groups(groups: &mut Vec<Group>, query: &str) -> HashSet<String> {
    let mut trimmed = HashSet::new();
    if query.is_empty() {
        return trimmed;
    }
    let hit = |s: &str| s.to_lowercase().contains(query);
    groups.retain_mut(|group| {
        if hit(&group.name) {
            return true;
        }
        let before = group.items.len();
        group
            .items
            .retain(|i| hit(&i.name) || hit(&i.url) || hit(&i.host));
        if group.items.is_empty() {
            return false;
        }
        if group.items.len() < before {
            trimmed.insert(group.key.clone());
        }
        true
    });
    trimmed
}

#[derive(Debug)]
pub struct Tree {
    pub groups: Vec<Group>,
    pub rows: Vec<Row>,
    is_downloads: bool,
    base_groups: Vec<Group>,
    sort: Option<SortSpec>,
    expanded: HashSet<String>,
    index: HashMap<String, (usize, usize)>,
    selected: HashSet<RowKey>,
    anchor: Option<RowKey>,
    lead: Option<RowKey>,
    query: String,
    trimmed: HashSet<String>,
}

impl Default for Tree {
    fn default() -> Self {
        Self::new(true)
    }
}

impl Tree {
    #[must_use]
    pub fn new(is_downloads: bool) -> Self {
        Self::with_expanded(is_downloads, std::iter::empty())
    }

    #[must_use]
    pub fn with_expanded(is_downloads: bool, expanded: impl IntoIterator<Item = String>) -> Self {
        Self {
            groups: Vec::new(),
            rows: Vec::new(),
            is_downloads,
            base_groups: Vec::new(),
            sort: None,
            expanded: expanded.into_iter().collect(),
            index: HashMap::new(),
            selected: HashSet::new(),
            anchor: None,
            lead: None,
            query: String::new(),
            trimmed: HashSet::new(),
        }
    }

    pub fn set_query(&mut self, query: &str) -> Option<usize> {
        self.query = query.trim().to_lowercase();
        self.apply_sort_and_rebuild();
        self.prune_selection();
        self.lead_row()
    }

    #[must_use]
    pub fn match_counts(&self) -> Option<(usize, usize)> {
        if self.query.is_empty() {
            return None;
        }
        let count = |groups: &[Group]| groups.iter().map(|g| g.items.len()).sum();
        Some((count(&self.groups), count(&self.base_groups)))
    }

    #[must_use]
    pub fn is_trimmed(&self, key: &str) -> bool {
        self.trimmed.contains(key)
    }

    #[must_use]
    pub fn expanded_keys(&self) -> Vec<String> {
        let mut keys: Vec<String> = self.expanded.iter().cloned().collect();
        keys.sort();
        keys
    }

    pub fn prune_expanded(&mut self, valid_keys: &HashSet<String>) -> bool {
        let before = self.expanded.len();
        self.expanded.retain(|key| valid_keys.contains(key));
        self.expanded.len() != before
    }

    pub fn expand_keys(&mut self, keys: impl IntoIterator<Item = String>) -> bool {
        let before = self.expanded.len();
        self.expanded.extend(keys);
        let changed = self.expanded.len() != before;
        if changed {
            self.rebuild();
        }
        changed
    }

    pub fn rename_expanded_key(&mut self, old: &str, new: String) -> bool {
        if self.expanded.remove(old) {
            self.expanded.insert(new);
            return true;
        }
        false
    }

    #[must_use]
    pub const fn sort_spec(&self) -> Option<SortSpec> {
        self.sort
    }

    pub fn set_groups(&mut self, groups: Vec<Group>, selected: Option<usize>) -> Option<usize> {
        self.base_groups = groups;
        self.apply_sort_and_rebuild();
        self.prune_selection();
        if let Some(lead) = self.lead_row() {
            return Some(lead);
        }
        let last = self.rows.len().checked_sub(1)?;
        selected.map(|s| s.min(last))
    }

    pub fn set_sort(&mut self, sort: Option<SortSpec>) -> Option<usize> {
        self.sort = sort;
        self.apply_sort_and_rebuild();
        self.prune_selection();
        self.lead_row()
    }

    pub fn clear_sort(&mut self) -> Option<usize> {
        self.set_sort(None)
    }

    fn apply_sort_and_rebuild(&mut self) {
        self.groups.clone_from(&self.base_groups);
        self.trimmed = filter_groups(&mut self.groups, &self.query);
        if let Some(spec) = self.sort {
            sort_groups(&mut self.groups, spec, self.is_downloads);
        }
        self.index = self
            .groups
            .iter()
            .enumerate()
            .flat_map(|(g, group)| {
                group
                    .items
                    .iter()
                    .enumerate()
                    .map(move |(i, item)| (item.id.clone(), (g, i)))
            })
            .collect();
        self.rebuild();
    }

    fn rebuild(&mut self) {
        self.rows.clear();
        for (g, group) in self.groups.iter().enumerate() {
            self.rows.push(Row::Package(g));
            if self.expanded.contains(&group.key) || self.trimmed.contains(&group.key) {
                self.rows
                    .extend((0..group.items.len()).map(|i| Row::Item(g, i)));
            }
        }
    }

    fn prune_selection(&mut self) {
        let visible: HashSet<RowKey> = (0..self.rows.len())
            .filter_map(|r| self.row_key(r))
            .collect();
        self.selected.retain(|k| visible.contains(k));
        if self.anchor.as_ref().is_some_and(|k| !visible.contains(k)) {
            self.anchor = None;
        }
        if self.lead.as_ref().is_some_and(|k| !visible.contains(k)) {
            self.lead = None;
        }
    }

    #[must_use]
    pub fn row_key(&self, row: usize) -> Option<RowKey> {
        match self.rows.get(row)? {
            Row::Package(g) => Some(RowKey::Package(self.groups[*g].key.clone())),
            Row::Item(g, i) => Some(RowKey::Item(self.groups[*g].items[*i].id.clone())),
        }
    }

    #[must_use]
    pub fn row_of_key(&self, key: &RowKey) -> Option<usize> {
        (0..self.rows.len()).find(|&r| self.row_key(r).as_ref() == Some(key))
    }

    #[must_use]
    pub fn is_row_selected(&self, row: usize) -> bool {
        self.row_key(row)
            .is_some_and(|key| self.selected.contains(&key))
    }

    #[must_use]
    pub fn lead_row(&self) -> Option<usize> {
        self.lead.as_ref().and_then(|k| self.row_of_key(k))
    }

    #[must_use]
    pub fn selected_rows(&self) -> Vec<usize> {
        (0..self.rows.len())
            .filter(|&r| self.is_row_selected(r))
            .collect()
    }

    pub fn select_only(&mut self, row: usize) {
        self.selected.clear();
        if let Some(key) = self.row_key(row) {
            self.selected.insert(key.clone());
            self.anchor = Some(key.clone());
            self.lead = Some(key);
        } else {
            self.anchor = None;
            self.lead = None;
        }
    }

    pub fn clear_selection(&mut self) {
        self.selected.clear();
        self.anchor = None;
        self.lead = None;
    }

    pub fn select_range_to(&mut self, target_row: usize) -> Option<usize> {
        if self.rows.is_empty() {
            return None;
        }
        let target = target_row.min(self.rows.len() - 1);
        let anchor_row = self
            .anchor
            .as_ref()
            .and_then(|k| self.row_of_key(k))
            .or_else(|| self.lead_row())
            .unwrap_or(0);
        if self.anchor.is_none() {
            self.anchor = self.row_key(anchor_row);
        }
        let (lo, hi) = if anchor_row <= target {
            (anchor_row, target)
        } else {
            (target, anchor_row)
        };
        self.selected.clear();
        for r in lo..=hi {
            if let Some(key) = self.row_key(r) {
                self.selected.insert(key);
            }
        }
        self.lead = self.row_key(target);
        Some(target)
    }

    pub fn toggle_row(&mut self, row: usize) -> bool {
        let Some(key) = self.row_key(row) else {
            return false;
        };
        let now_selected = if self.selected.remove(&key) {
            false
        } else {
            self.selected.insert(key.clone());
            true
        };
        self.anchor = Some(key.clone());
        self.lead = Some(key);
        now_selected
    }

    pub fn move_lead(&mut self, delta: isize) -> Option<usize> {
        let last = self.rows.len().checked_sub(1)?;
        let current = self.lead_row().unwrap_or(0);
        let next = current.saturating_add_signed(delta).min(last);
        self.lead = self.row_key(next);
        Some(next)
    }

    pub fn toggle_lead(&mut self) -> Option<(usize, bool)> {
        let row = self.lead_row()?;
        let now_selected = self.toggle_row(row);
        Some((row, now_selected))
    }

    pub fn select_all(&mut self) -> Option<usize> {
        let last = self.rows.len().checked_sub(1)?;
        self.selected.clear();
        for r in 0..self.rows.len() {
            if let Some(key) = self.row_key(r) {
                self.selected.insert(key);
            }
        }
        self.anchor = self.row_key(0);
        let lead = self.lead_row().unwrap_or(last);
        self.lead = self.row_key(lead);
        Some(lead)
    }

    pub fn step_range(&mut self, target: MoveTarget) -> Option<usize> {
        let last = self.rows.len().checked_sub(1)?;
        let current = self.lead_row().unwrap_or(0);
        let next = match target {
            MoveTarget::Up => current.saturating_sub(1),
            MoveTarget::Down => (current + 1).min(last),
            MoveTarget::Home => 0,
            MoveTarget::End => last,
            MoveTarget::PageUp(n) => current.saturating_sub(n.max(1)),
            MoveTarget::PageDown(n) => current.saturating_add(n.max(1)).min(last),
        };
        self.select_range_to(next)
    }

    pub fn collapse_or_parent(&mut self) -> Option<usize> {
        let row = self.lead_row()?;
        match self.rows.get(row).copied()? {
            Row::Package(g) => {
                if self.is_expanded(g) {
                    let key = self.groups[g].key.clone();
                    self.expanded.remove(&key);
                    self.rebuild();
                    let pkg_row = self.row_of_key(&RowKey::Package(key))?;
                    self.select_only(pkg_row);
                    Some(pkg_row)
                } else {
                    Some(row)
                }
            }
            Row::Item(g, _) => {
                let pkg_row = self.rows.iter().position(|r| *r == Row::Package(g))?;
                self.select_only(pkg_row);
                Some(pkg_row)
            }
        }
    }

    pub fn expand_selected(&mut self) -> Option<usize> {
        let row = self.lead_row()?;
        if let Some(Row::Package(g)) = self.rows.get(row).copied()
            && !self.is_expanded(g)
        {
            let key = self.groups[g].key.clone();
            self.expanded.insert(key.clone());
            self.rebuild();
            return self.row_of_key(&RowKey::Package(key));
        }
        Some(row)
    }

    pub fn expand_all(&mut self) -> Option<usize> {
        for group in &self.groups {
            self.expanded.insert(group.key.clone());
        }
        self.rebuild();
        self.lead_row()
    }

    pub fn collapse_all(&mut self) -> Option<usize> {
        for g in 0..self.groups.len() {
            let key = self.groups[g].key.clone();
            if self.expanded.remove(&key) {
                self.collapse_selection_for_group(g, &key);
            }
        }
        self.rebuild();
        self.lead_row()
    }

    fn collapse_selection_for_group(&mut self, group: usize, key: &str) {
        let hidden: HashSet<RowKey> = self.groups[group]
            .items
            .iter()
            .map(|i| RowKey::Item(i.id.clone()))
            .collect();
        let had_hidden = self.selected.iter().any(|k| hidden.contains(k));
        self.selected.retain(|k| !hidden.contains(k));
        if had_hidden {
            self.selected.insert(RowKey::Package(key.to_owned()));
        }
        if self.lead.as_ref().is_some_and(|k| hidden.contains(k)) {
            self.lead = Some(RowKey::Package(key.to_owned()));
        }
        if self.anchor.as_ref().is_some_and(|k| hidden.contains(k)) {
            self.anchor = Some(RowKey::Package(key.to_owned()));
        }
    }

    #[must_use]
    pub fn selected_ids(&self) -> Vec<String> {
        let mut out = Vec::new();
        for row in self.selected_rows() {
            for id in self.ids_at(row) {
                if !out.contains(&id) {
                    out.push(id);
                }
            }
        }
        out
    }

    #[must_use]
    pub fn selected_urls(&self) -> Vec<String> {
        let mut out = Vec::new();
        for row in self.selected_rows() {
            for url in self.urls_at(row) {
                if !out.contains(&url) {
                    out.push(url);
                }
            }
        }
        out
    }

    #[must_use]
    pub fn selected_package_keys(&self) -> Vec<String> {
        let mut out = Vec::new();
        for row in self.selected_rows() {
            if let Some(group) = self.group_of(row)
                && !out.contains(&group.key)
            {
                out.push(group.key.clone());
            }
        }
        out
    }

    #[must_use]
    pub fn selected_remove_split(&self) -> (Vec<String>, Vec<String>) {
        let mut full_packages = Vec::new();
        let mut item_ids = Vec::new();
        for row in self.selected_rows() {
            if let Some(Row::Package(g)) = self.rows.get(row) {
                let key = &self.groups[*g].key;
                if self.trimmed.contains(key) {
                    for item in &self.groups[*g].items {
                        if !item_ids.contains(&item.id) {
                            item_ids.push(item.id.clone());
                        }
                    }
                } else if !full_packages.contains(key) {
                    full_packages.push(key.clone());
                }
            }
        }
        for row in self.selected_rows() {
            if let Some(Row::Item(g, i)) = self.rows.get(row) {
                let pkg_key = &self.groups[*g].key;
                let item_id = &self.groups[*g].items[*i].id;
                if !full_packages.contains(pkg_key) && !item_ids.contains(item_id) {
                    item_ids.push(item_id.clone());
                }
            }
        }
        (full_packages, item_ids)
    }

    #[must_use]
    pub fn reordered_package_keys(&self, dir: Reorder) -> Option<Vec<String>> {
        let keys: Vec<String> = self.base_groups.iter().map(|g| g.key.clone()).collect();
        let mut picked: HashSet<String> = self.selected_package_keys().into_iter().collect();
        if picked.is_empty()
            && let Some(row) = self.lead_row()
            && let Some(group) = self.group_of(row)
        {
            picked.insert(group.key.clone());
        }
        move_picked(keys, &picked, dir)
    }

    #[must_use]
    pub fn reordered_item_ids(&self, dir: Reorder) -> Option<Vec<String>> {
        let mut rows = self.selected_rows();
        if rows.is_empty() {
            rows.extend(self.lead_row());
        }
        let mut picked = HashSet::new();
        for row in rows {
            match self.rows.get(row) {
                Some(Row::Item(g, i)) => {
                    picked.insert(self.groups[*g].items[*i].id.clone());
                }
                Some(Row::Package(_)) => return None,
                None => {}
            }
        }
        if picked.is_empty() {
            return None;
        }
        let mut out = Vec::new();
        for group in &self.base_groups {
            let ids = group.items.iter().map(|i| i.id.clone()).collect();
            out.extend(move_picked(ids, &picked, dir).unwrap_or_default());
        }
        Some(out)
    }

    pub fn is_expanded(&self, group: usize) -> bool {
        self.groups
            .get(group)
            .is_some_and(|g| self.expanded.contains(&g.key) || self.trimmed.contains(&g.key))
    }

    pub fn toggle(&mut self, group: usize, selected: Option<usize>) -> Option<usize> {
        let key = self.groups.get(group)?.key.clone();
        let before = selected.and_then(|s| self.rows.get(s).copied());
        let collapsing = self.expanded.remove(&key);
        if !collapsing {
            self.expanded.insert(key.clone());
        }
        self.rebuild();
        if collapsing {
            self.collapse_selection_for_group(group, &key);
        }
        let target = match before? {
            Row::Item(g, _) if g == group && !self.is_expanded(group) => Row::Package(g),
            row => row,
        };
        self.rows.iter().position(|r| *r == target)
    }

    pub fn group_of(&self, row: usize) -> Option<&Group> {
        match self.rows.get(row)? {
            Row::Package(g) | Row::Item(g, _) => self.groups.get(*g),
        }
    }

    fn items_at(&self, row: usize) -> &[ItemRow] {
        match self.rows.get(row) {
            Some(Row::Package(g)) => &self.groups[*g].items,
            Some(Row::Item(g, i)) => std::slice::from_ref(&self.groups[*g].items[*i]),
            None => &[],
        }
    }

    pub fn ids_at(&self, row: usize) -> Vec<String> {
        self.items_at(row).iter().map(|i| i.id.clone()).collect()
    }

    pub fn urls_at(&self, row: usize) -> Vec<String> {
        self.items_at(row).iter().map(|i| i.url.clone()).collect()
    }

    #[must_use]
    pub fn overview(&self) -> OverviewStats {
        let selected_rows = self.selected_rows();
        let selected = !selected_rows.is_empty();
        let mut pkgs: HashSet<usize> = HashSet::new();
        let mut items: HashSet<(usize, usize)> = HashSet::new();
        if selected {
            for row in selected_rows {
                match self.rows.get(row) {
                    Some(Row::Package(g)) => {
                        pkgs.insert(*g);
                        for i in 0..self.groups[*g].items.len() {
                            items.insert((*g, i));
                        }
                    }
                    Some(Row::Item(g, i)) => {
                        pkgs.insert(*g);
                        items.insert((*g, *i));
                    }
                    None => {}
                }
            }
        } else {
            for (g, group) in self.groups.iter().enumerate() {
                pkgs.insert(g);
                for i in 0..group.items.len() {
                    items.insert((g, i));
                }
            }
        }

        let mut stats = OverviewStats {
            selected,
            packages: pkgs.len(),
            links: items.len(),
            ..OverviewStats::default()
        };
        let mut hosts: HashSet<&str> = HashSet::new();
        let mut all_completed = true;
        for (g, i) in items {
            let item = &self.groups[g].items[i];
            if !item.host.is_empty() {
                hosts.insert(item.host.as_str());
            }
            let loaded = item.loaded();
            stats.loaded_bytes = stats.loaded_bytes.saturating_add(loaded);
            if let Some(size) = item.size {
                stats.total_bytes = stats.total_bytes.saturating_add(size);
                if !item.completed() {
                    stats.remaining_bytes = stats
                        .remaining_bytes
                        .saturating_add(size.saturating_sub(loaded));
                }
            } else {
                stats.unknown_size_links += 1;
            }
            if !item.completed() {
                all_completed = false;
            }
            stats.speed = stats.speed.saturating_add(item.speed);
            match item.online {
                Availability::Online => stats.online += 1,
                Availability::Offline { .. } => stats.offline += 1,
                Availability::Unknown => stats.unknown_status += 1,
            }
        }
        stats.hosters = hosts.len();
        stats.eta = if all_completed || stats.links == 0 || stats.unknown_size_links == stats.links
        {
            None
        } else {
            eta_secs(stats.remaining_bytes, stats.speed)
        };
        stats
    }

    pub fn apply(&mut self, event: &CoreEvent) -> bool {
        let (id, update): (&str, &dyn Fn(&mut ItemRow)) = match event {
            CoreEvent::ItemProgress {
                item_id,
                done,
                total,
                speed,
            } => (item_id, &|item: &mut ItemRow| {
                item.done = *done;
                item.size = total.or(item.size);
                item.speed = *speed;
            }),
            CoreEvent::ItemState {
                item_id, status, ..
            } => (item_id, &|item: &mut ItemRow| {
                item.status = Some(*status);
                if matches!(status, DownloadStatus::Paused | DownloadStatus::Failed) {
                    item.speed = 0;
                }
            }),
            _ => return false,
        };
        let Some(&(g, i)) = self.index.get(id) else {
            return false;
        };
        update(&mut self.groups[g].items[i]);
        true
    }

    pub fn progress(&self, row: usize) -> Option<f32> {
        match self.rows.get(row)? {
            Row::Package(g) => self.groups[*g].progress(),
            Row::Item(g, i) => self.groups[*g].items[*i].progress(),
        }
    }

    pub fn download_cell(&self, row: usize, col: usize) -> String {
        match self.rows.get(row) {
            Some(Row::Package(g)) => {
                let group = &self.groups[*g];
                match col {
                    0 => group.name.clone(),
                    1 => format!("{} files", group.items.len()),
                    2 => group.size_label(),
                    PROGRESS_COL => {
                        progress_label(group.progress(), group.items.iter().map(|i| i.done).sum())
                    }
                    4 => speed_label(group.speed()),
                    6 => group.eta().map_or_else(String::new, format_eta),
                    7 => format_bytes(group.loaded()),
                    9 => format_epoch_ms(group.created_at),
                    _ => String::new(),
                }
            }
            Some(Row::Item(g, i)) => {
                let item = &self.groups[*g].items[*i];
                match col {
                    0 => item.name.clone(),
                    1 => item.host.clone(),
                    2 => item.size.map_or_else(String::new, format_bytes),
                    PROGRESS_COL => progress_label(item.progress(), item.done),
                    4 => speed_label(item.speed),
                    5 => item
                        .status
                        .map_or_else(String::new, |s| s.as_str().to_owned()),
                    6 => item.eta().map_or_else(String::new, format_eta),
                    7 => format_bytes(item.loaded()),
                    8 => item.priority.to_string(),
                    9 => format_epoch_ms(item.created_at),
                    _ => String::new(),
                }
            }
            None => String::new(),
        }
    }

    pub fn grabber_cell(&self, row: usize, col: usize) -> String {
        match self.rows.get(row) {
            Some(Row::Package(g)) => {
                let group = &self.groups[*g];
                match col {
                    0 => group.name.clone(),
                    1 => format!("{} links", group.items.len()),
                    2 => group.size_label(),
                    3 => {
                        let (online, _, total) = group.availability_counts();
                        if total == 0 {
                            String::new()
                        } else {
                            format!("{online}/{total} online")
                        }
                    }
                    4 => group.items.first().map_or_else(String::new, |i| {
                        fetchdeck_core::linkgrabber::rules::resolve_download_folder(
                            &i.folder,
                            &group.name,
                        )
                    }),
                    6 => format_epoch_ms(group.created_at),
                    _ => String::new(),
                }
            }
            Some(Row::Item(g, i)) => {
                let group = &self.groups[*g];
                let item = &group.items[*i];
                match col {
                    0 => item.name.clone(),
                    1 => item.host.clone(),
                    2 => item.size.map_or_else(String::new, format_bytes),
                    3 => match item.online {
                        Availability::Online => "online".to_owned(),
                        Availability::Offline { status: Some(code) } => format!("offline ({code})"),
                        Availability::Offline { status: None } => "offline".to_owned(),
                        Availability::Unknown => "unknown".to_owned(),
                    },
                    4 => fetchdeck_core::linkgrabber::rules::resolve_download_folder(
                        &item.folder,
                        &group.name,
                    ),
                    5 => item.priority.to_string(),
                    6 => format_epoch_ms(item.created_at),
                    _ => String::new(),
                }
            }
            None => String::new(),
        }
    }
    pub fn download_target(&self, row: usize) -> Option<(PropertiesTarget, PropertiesForm)> {
        match self.rows.get(row)? {
            Row::Package(g) => {
                let group = &self.groups[*g];
                Some((
                    PropertiesTarget::DownloadPackage {
                        package_id: group.key.clone(),
                    },
                    PropertiesForm::for_package(group),
                ))
            }
            Row::Item(g, i) => {
                let group = &self.groups[*g];
                let item = &group.items[*i];
                Some((
                    PropertiesTarget::DownloadItem {
                        package_id: group.key.clone(),
                        item_id: item.id.clone(),
                    },
                    PropertiesForm::for_item(group, item),
                ))
            }
        }
    }

    pub fn grabber_target(&self, row: usize) -> Option<(PropertiesTarget, PropertiesForm)> {
        match self.rows.get(row)? {
            Row::Package(g) => {
                let group = &self.groups[*g];
                Some((
                    PropertiesTarget::GrabberPackage {
                        package_name: group.key.clone(),
                    },
                    PropertiesForm::for_package(group),
                ))
            }
            Row::Item(g, i) => {
                let group = &self.groups[*g];
                let item = &group.items[*i];
                Some((
                    PropertiesTarget::GrabberLink {
                        package_name: group.key.clone(),
                        link_id: item.id.clone(),
                    },
                    PropertiesForm::for_item(group, item),
                ))
            }
        }
    }

    #[must_use]
    pub fn all_item_ids(&self) -> Vec<String> {
        self.groups
            .iter()
            .flat_map(|g| g.items.iter().map(|i| i.id.clone()))
            .collect()
    }
}

fn sort_groups(groups: &mut [Group], spec: SortSpec, is_downloads: bool) {
    let apply_dir = |ord: std::cmp::Ordering| match spec.dir {
        SortDir::Asc => ord,
        SortDir::Desc => ord.reverse(),
    };
    for group in groups.iter_mut() {
        group.items.sort_by(|a, b| {
            apply_dir(cmp_item(a, b, spec.col, is_downloads))
                .then_with(|| {
                    a.name
                        .to_ascii_lowercase()
                        .cmp(&b.name.to_ascii_lowercase())
                })
                .then_with(|| a.id.cmp(&b.id))
        });
    }
    groups.sort_by(|a, b| {
        apply_dir(cmp_group(a, b, spec.col, is_downloads))
            .then_with(|| {
                a.name
                    .to_ascii_lowercase()
                    .cmp(&b.name.to_ascii_lowercase())
            })
            .then_with(|| a.key.cmp(&b.key))
    });
}

fn availability_rank(a: Availability) -> u8 {
    match a {
        Availability::Online => 2,
        Availability::Unknown => 1,
        Availability::Offline { .. } => 0,
    }
}

fn cmp_item(a: &ItemRow, b: &ItemRow, col: usize, is_downloads: bool) -> std::cmp::Ordering {
    if is_downloads {
        match col {
            0 => a
                .name
                .to_ascii_lowercase()
                .cmp(&b.name.to_ascii_lowercase()),
            1 => a
                .host
                .to_ascii_lowercase()
                .cmp(&b.host.to_ascii_lowercase()),
            2 => a.size.unwrap_or(0).cmp(&b.size.unwrap_or(0)),
            PROGRESS_COL => a
                .progress()
                .unwrap_or(-1.0)
                .total_cmp(&b.progress().unwrap_or(-1.0))
                .then_with(|| a.done.cmp(&b.done)),
            4 => a.speed.cmp(&b.speed),
            5 => a
                .status
                .map_or("", DownloadStatus::as_str)
                .cmp(b.status.map_or("", DownloadStatus::as_str)),
            6 => a.eta().cmp(&b.eta()),
            7 => a.loaded().cmp(&b.loaded()),
            8 => a.priority.cmp(&b.priority),
            9 => a.created_at.cmp(&b.created_at),
            _ => std::cmp::Ordering::Equal,
        }
    } else {
        match col {
            0 => a
                .name
                .to_ascii_lowercase()
                .cmp(&b.name.to_ascii_lowercase()),
            1 => a
                .host
                .to_ascii_lowercase()
                .cmp(&b.host.to_ascii_lowercase()),
            2 => a.size.unwrap_or(0).cmp(&b.size.unwrap_or(0)),
            3 => availability_rank(a.online).cmp(&availability_rank(b.online)),
            4 => a
                .folder
                .to_ascii_lowercase()
                .cmp(&b.folder.to_ascii_lowercase()),
            5 => a.priority.cmp(&b.priority),
            6 => a.created_at.cmp(&b.created_at),
            _ => std::cmp::Ordering::Equal,
        }
    }
}

fn cmp_group(a: &Group, b: &Group, col: usize, is_downloads: bool) -> std::cmp::Ordering {
    if is_downloads {
        match col {
            0 => a
                .name
                .to_ascii_lowercase()
                .cmp(&b.name.to_ascii_lowercase()),
            1 => a.items.len().cmp(&b.items.len()),
            2 => a.size().unwrap_or(0).cmp(&b.size().unwrap_or(0)),
            PROGRESS_COL => a
                .progress()
                .unwrap_or(-1.0)
                .total_cmp(&b.progress().unwrap_or(-1.0))
                .then_with(|| {
                    let da: u64 = a.items.iter().map(|i| i.done).sum();
                    let db: u64 = b.items.iter().map(|i| i.done).sum();
                    da.cmp(&db)
                }),
            4 => {
                let sa: u64 = a.items.iter().map(|i| i.speed).sum();
                let sb: u64 = b.items.iter().map(|i| i.speed).sum();
                sa.cmp(&sb)
            }
            5 => {
                let sa = a
                    .items
                    .first()
                    .and_then(|i| i.status)
                    .map_or("", DownloadStatus::as_str);
                let sb = b
                    .items
                    .first()
                    .and_then(|i| i.status)
                    .map_or("", DownloadStatus::as_str);
                sa.cmp(sb)
            }
            6 => a.eta().cmp(&b.eta()),
            7 => a.loaded().cmp(&b.loaded()),
            8 => a.max_priority().cmp(&b.max_priority()),
            9 => a.created_at.cmp(&b.created_at),
            _ => std::cmp::Ordering::Equal,
        }
    } else {
        match col {
            0 => a
                .name
                .to_ascii_lowercase()
                .cmp(&b.name.to_ascii_lowercase()),
            1 => a.items.len().cmp(&b.items.len()),
            2 => a.size().unwrap_or(0).cmp(&b.size().unwrap_or(0)),
            3 => {
                let oa = a
                    .items
                    .iter()
                    .filter(|i| i.online == Availability::Online)
                    .count();
                let ob = b
                    .items
                    .iter()
                    .filter(|i| i.online == Availability::Online)
                    .count();
                oa.cmp(&ob)
            }
            4 => a
                .folder
                .to_ascii_lowercase()
                .cmp(&b.folder.to_ascii_lowercase()),
            5 => a.max_priority().cmp(&b.max_priority()),
            6 => a.created_at.cmp(&b.created_at),
            _ => std::cmp::Ordering::Equal,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PropertiesTarget {
    DownloadPackage {
        package_id: String,
    },
    DownloadItem {
        package_id: String,
        item_id: String,
    },
    GrabberPackage {
        package_name: String,
    },
    GrabberLink {
        package_name: String,
        link_id: String,
    },
}

impl PropertiesTarget {
    #[must_use]
    pub const fn is_downloads(&self) -> bool {
        matches!(
            self,
            Self::DownloadPackage { .. } | Self::DownloadItem { .. }
        )
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PropertiesForm {
    pub title: String,
    pub is_file: bool,
    pub package_name: String,
    pub filename: String,
    pub download_folder: String,
    pub archive_password: String,
    pub original_passwords: Vec<String>,
    pub auto_extract: Option<bool>,
}

impl PropertiesForm {
    fn for_package(group: &Group) -> Self {
        Self {
            title: format!("Package Properties: {}", group.name),
            is_file: false,
            package_name: group.name.clone(),
            filename: String::new(),
            download_folder: group.folder.clone(),
            archive_password: group.passwords.first().cloned().unwrap_or_default(),
            original_passwords: group.passwords.clone(),
            auto_extract: group.shared_auto_extract(),
        }
    }

    fn for_item(group: &Group, item: &ItemRow) -> Self {
        Self {
            title: format!("File Properties: {}", item.name),
            is_file: true,
            package_name: group.name.clone(),
            filename: item.name.clone(),
            download_folder: if item.folder.is_empty() {
                group.folder.clone()
            } else {
                item.folder.clone()
            },
            archive_password: group.passwords.first().cloned().unwrap_or_default(),
            original_passwords: group.passwords.clone(),
            auto_extract: item.auto_extract,
        }
    }

    pub fn to_update(&self) -> Result<PropertiesUpdate, String> {
        let package_name = self.package_name.trim();
        if package_name.is_empty() {
            return Err("Package name must not be empty".to_owned());
        }
        let download_folder = self.download_folder.trim();
        if download_folder.is_empty() {
            return Err("Save to folder must not be empty".to_owned());
        }
        let filename = if self.is_file {
            let name = self.filename.trim();
            if name.is_empty()
                || name == "."
                || name == ".."
                || name.contains(['/', '\\', ':'])
                || name.bytes().any(|b| b < 0x20 || b == 0x7f)
            {
                return Err("File name must be a valid single file name".to_owned());
            }
            Some(name.to_owned())
        } else {
            None
        };
        let pw = self.archive_password.trim();
        let passwords = if pw.is_empty() {
            Vec::new()
        } else if self.original_passwords.first().map(String::as_str) == Some(pw) {
            self.original_passwords.clone()
        } else {
            vec![pw.to_owned()]
        };
        Ok(PropertiesUpdate {
            package_name: package_name.to_owned(),
            download_folder: download_folder.to_owned(),
            filename,
            passwords,
            auto_extract: self.auto_extract,
        })
    }
}

#[must_use]
pub const fn auto_extract_label(choice: Option<bool>) -> &'static str {
    match choice {
        None => "Auto Extract: Default",
        Some(true) => "Auto Extract: Enabled",
        Some(false) => "Auto Extract: Disabled",
    }
}

#[must_use]
pub const fn file_type_label(ft: FileType) -> &'static str {
    match ft {
        FileType::Audio => "Audio File",
        FileType::Archive => "Archive File",
        FileType::Video => "Video File",
        FileType::Document => "Document File",
        FileType::Executable => "Executable",
        FileType::Subtitle => "Subtitle File",
        FileType::Hash => "Hash File",
        FileType::Image => "Image File",
        FileType::Unknown => "Other",
    }
}

#[derive(Debug, Clone)]
pub struct GrabberViews {
    pub file_types_enabled: bool,
    pub hosters_enabled: bool,
    pub hidden_types: HashSet<FileType>,
    pub hidden_hosters: HashSet<String>,
}

impl Default for GrabberViews {
    fn default() -> Self {
        Self {
            file_types_enabled: true,
            hosters_enabled: true,
            hidden_types: HashSet::new(),
            hidden_hosters: HashSet::new(),
        }
    }
}

impl GrabberViews {
    #[must_use]
    pub fn matches(&self, record: &StagedLinkRecord) -> bool {
        let type_ok =
            !self.file_types_enabled || !self.hidden_types.contains(&record.link.file_type);
        let host_ok = !self.hosters_enabled || !self.hidden_hosters.contains(&record.link.host);
        type_ok && host_ok
    }

    #[must_use]
    pub fn visible_links(&self, staged: &[StagedLinkRecord]) -> Vec<StagedLinkRecord> {
        staged.iter().filter(|r| self.matches(r)).cloned().collect()
    }

    #[must_use]
    pub fn file_type_counts(staged: &[StagedLinkRecord]) -> Vec<(FileType, usize)> {
        let mut counts: HashMap<FileType, usize> = HashMap::new();
        for record in staged {
            *counts.entry(record.link.file_type).or_insert(0) += 1;
        }
        let mut out: Vec<(FileType, usize)> = counts.into_iter().collect();
        out.sort_by_key(|(ft, _)| file_type_label(*ft));
        out
    }

    #[must_use]
    pub fn hoster_counts(staged: &[StagedLinkRecord]) -> Vec<(String, usize)> {
        let mut counts: HashMap<&str, usize> = HashMap::new();
        for record in staged {
            *counts.entry(record.link.host.as_str()).or_insert(0) += 1;
        }
        let mut out: Vec<(String, usize)> = counts
            .into_iter()
            .map(|(host, count)| (host.to_owned(), count))
            .collect();
        out.sort_by(|a, b| a.0.cmp(&b.0));
        out
    }

    #[must_use]
    pub fn is_type_visible(&self, ft: FileType) -> bool {
        !self.hidden_types.contains(&ft)
    }

    pub fn set_type_visible(&mut self, ft: FileType, visible: bool) {
        if visible {
            self.hidden_types.remove(&ft);
        } else {
            self.hidden_types.insert(ft);
        }
    }

    #[must_use]
    pub fn is_hoster_visible(&self, host: &str) -> bool {
        !self.hidden_hosters.contains(host)
    }

    pub fn set_hoster_visible(&mut self, host: &str, visible: bool) {
        if visible {
            self.hidden_hosters.remove(host);
        } else {
            self.hidden_hosters.insert(host.to_owned());
        }
    }

    pub fn prune(&mut self, staged: &[StagedLinkRecord]) {
        self.hidden_types
            .retain(|ft| staged.iter().any(|r| r.link.file_type == *ft));
        self.hidden_hosters
            .retain(|host| staged.iter().any(|r| &r.link.host == host));
    }
}

fn move_picked(
    mut keys: Vec<String>,
    picked: &HashSet<String>,
    dir: Reorder,
) -> Option<Vec<String>> {
    if keys.len() < 2 || !keys.iter().any(|k| picked.contains(k)) {
        return None;
    }
    let original = keys.clone();
    match dir {
        Reorder::Up => {
            for i in 1..keys.len() {
                if picked.contains(&keys[i]) && !picked.contains(&keys[i - 1]) {
                    keys.swap(i - 1, i);
                }
            }
        }
        Reorder::Down => {
            for i in (0..keys.len() - 1).rev() {
                if picked.contains(&keys[i]) && !picked.contains(&keys[i + 1]) {
                    keys.swap(i, i + 1);
                }
            }
        }
        Reorder::Top | Reorder::Bottom => {
            let (mut moved, mut rest): (Vec<_>, Vec<_>) =
                keys.into_iter().partition(|k| picked.contains(k));
            keys = if dir == Reorder::Top {
                moved.extend(rest);
                moved
            } else {
                rest.extend(moved);
                rest
            };
        }
    }
    (keys != original).then_some(keys)
}

pub fn download_groups(packages: &[PackageSnapshot]) -> Vec<Group> {
    packages
        .iter()
        .map(|p| Group {
            key: p.package.id.clone(),
            name: p.package.name.clone(),
            folder: p.package.download_folder.clone(),
            passwords: p.package.passwords.clone(),
            created_at: p.package.created_at,
            items: p
                .items
                .iter()
                .map(|i| ItemRow {
                    id: i.id.clone(),
                    name: i.filename.clone(),
                    host: i.host.clone(),
                    size: i.final_size,
                    done: i.byte_map.as_ref().map_or(0, marked_bytes),
                    status: Some(i.status),
                    folder: i.effective_folder(&p.package).to_owned(),
                    url: i.url.clone(),
                    auto_extract: i.auto_extract,
                    priority: i.priority,
                    created_at: i.created_at,
                    ..ItemRow::default()
                })
                .collect(),
        })
        .collect()
}

pub fn grabber_groups(staged: &[StagedLinkRecord]) -> Vec<Group> {
    let mut groups: Vec<Group> = Vec::new();
    for record in staged {
        let item = ItemRow {
            id: record.id.clone(),
            name: record.link.filename.clone(),
            host: record.link.host.clone(),
            size: record.link.file_size,
            online: record.link.availability,
            folder: record.download_folder.clone(),
            url: record.link.url.clone(),
            auto_extract: record.link.auto_extract,
            priority: record.link.priority,
            created_at: record.created_at,
            ..ItemRow::default()
        };
        match groups.iter_mut().find(|g| g.key == record.package_name) {
            Some(group) => {
                for pw in &record.link.passwords {
                    if !group.passwords.contains(pw) {
                        group.passwords.push(pw.clone());
                    }
                }
                group.created_at = group.created_at.min(record.created_at);
                group.items.push(item);
            }
            None => groups.push(Group {
                key: record.package_name.clone(),
                name: record.package_name.clone(),
                folder: record.download_folder.clone(),
                passwords: record.link.passwords.clone(),
                items: vec![item],
                created_at: record.created_at,
            }),
        }
    }
    groups
}

fn marked_bytes(snapshot: &ByteRangeSnapshot) -> u64 {
    snapshot.marked_areas.iter().map(|(_, len)| len).sum()
}

fn ratio(done: u64, total: u64) -> f32 {
    if total == 0 {
        return 0.0;
    }
    let permille = u128::from(done.min(total)) * 1000 / u128::from(total);
    f32::from(u16::try_from(permille).unwrap_or(1000)) / 1000.0
}

fn progress_label(progress: Option<f32>, done: u64) -> String {
    progress.map_or_else(|| format_bytes(done), |p| format!("{:.0}%", p * 100.0))
}

fn format_eta(secs: u64) -> String {
    let (d, h, m, s) = (secs / 86_400, secs / 3600 % 24, secs / 60 % 60, secs % 60);
    match (d, h, m) {
        (0, 0, 0) => format!("{s}s"),
        (0, 0, _) => format!("{m}m {s:02}s"),
        (0, _, _) => format!("{h}h {m:02}m"),
        _ => format!("{d}d {h:02}h"),
    }
}

#[must_use]
pub fn visible_columns(columns: &[&str], hidden: &[String]) -> Vec<usize> {
    (0..columns.len())
        .filter(|&c| c == 0 || !hidden.iter().any(|h| h == columns[c]))
        .collect()
}

pub fn toggle_column(hidden: &mut Vec<String>, name: &str) {
    if name == "Name" {
        return;
    }
    if let Some(pos) = hidden.iter().position(|h| h == name) {
        hidden.remove(pos);
    } else {
        hidden.push(name.to_owned());
    }
}

fn speed_label(speed: u64) -> String {
    if speed == 0 {
        String::new()
    } else {
        format_rate(speed)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ConnectionMode {
    Local,
    Remote,
}

pub const PIXELDRAIN_OFFICIAL_FLAG: &str = "pixeldrain.official";

const PIXELDRAIN_HOSTS: [&str; 7] = [
    "pixeldrain.com",
    "pixeldrain.net",
    "pixeldrain.nl",
    "pixeldrain.biz",
    "pixeldrain.tech",
    "pixeldrain.dev",
    "pixeldra.in",
];

#[must_use]
pub fn pixeldrain_notice_due(text: &str, form: &SettingsForm, accounts: &[AccountView]) -> bool {
    if form.pixeldrain_notice_seen
        || !form.pixeldrain_proxy
        || accounts.iter().any(|a| a.hoster == "pixeldrain")
    {
        return false;
    }
    text.split_whitespace().any(|token| {
        token.split_once("://").is_some_and(|(_, rest)| {
            let host = rest.split(['/', '?', '#']).next().unwrap_or_default();
            let host = host.to_ascii_lowercase();
            let host = host.strip_prefix("www.").unwrap_or(&host);
            PIXELDRAIN_HOSTS.contains(&host)
        })
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
#[allow(clippy::struct_excessive_bools)]
pub struct SettingsForm {
    pub download_dir: String,
    pub subfolder_by_package: bool,
    pub deep_analyze_unknown_html: bool,
    pub various_package_enabled: bool,
    pub various_package_limit: String,
    pub offline_package_enabled: bool,
    pub max_concurrent: String,
    pub max_chunks: String,
    pub collision: CollisionPolicy,
    pub auto_extract: bool,
    pub passwords: String,
    pub dlc_key_service_url: String,
    pub clicknload_enabled: bool,
    pub folder_watch_enabled: bool,
    pub folder_watch_dir: String,
    pub hoster_rules: String,
    pub schedule: String,
    pub proxies: String,
    pub keep_awake_while_downloading: bool,
    pub pixeldrain_proxy: bool,
    pub pixeldrain_notice_seen: bool,
    pub api_enabled: bool,
    pub api_bind: String,
    mode: ConnectionMode,
}

impl SettingsForm {
    pub fn from_config(config: &AppConfig) -> Self {
        Self {
            download_dir: config.default_download_dir.clone(),
            subfolder_by_package: config.subfolder_by_package,
            deep_analyze_unknown_html: config.deep_analyze_unknown_html,
            various_package_enabled: config.various_package_enabled,
            various_package_limit: config.various_package_limit.to_string(),
            offline_package_enabled: config.offline_package_enabled,
            max_concurrent: config.max_concurrent_downloads.to_string(),
            max_chunks: config.max_chunks_per_download.to_string(),
            collision: config.collision_policy,
            auto_extract: config.extraction.auto_extract_enabled,
            passwords: config.extraction.passwords.join("\n"),
            dlc_key_service_url: config.dlc_key_service_url.clone().unwrap_or_default(),
            clicknload_enabled: config.clicknload_enabled,
            folder_watch_enabled: config.folder_watch_enabled,
            folder_watch_dir: config.folder_watch_dir.clone().unwrap_or_default(),
            hoster_rules: format_hoster_rules(&config.hoster_rules),
            schedule: format_schedule(&config.schedule),
            proxies: format_proxy_rules(&config.proxies),
            keep_awake_while_downloading: config.keep_awake_while_downloading,
            pixeldrain_proxy: !config
                .plugin_flags
                .iter()
                .any(|f| f == PIXELDRAIN_OFFICIAL_FLAG),
            pixeldrain_notice_seen: config.pixeldrain_notice_seen,
            api_enabled: config.api_bind.is_some(),
            api_bind: config
                .api_bind
                .map_or_else(|| DEFAULT_API_BIND.to_owned(), |addr| addr.to_string()),
            mode: ConnectionMode::Local,
        }
    }

    #[must_use]
    pub const fn with_remote(mut self, remote: bool) -> Self {
        self.mode = if remote {
            ConnectionMode::Remote
        } else {
            ConnectionMode::Local
        };
        self
    }

    #[must_use]
    pub const fn can_browse_download_dir(&self) -> bool {
        matches!(self.mode, ConnectionMode::Local)
    }

    #[must_use]
    pub const fn show_api_settings(&self) -> bool {
        matches!(self.mode, ConnectionMode::Local)
    }

    pub fn merge(&self, mut fresh: AppConfig) -> Result<AppConfig, String> {
        let dir = self.download_dir.trim();
        if dir.is_empty() {
            return Err("Download folder must not be empty".to_owned());
        }
        dir.clone_into(&mut fresh.default_download_dir);
        fresh.subfolder_by_package = self.subfolder_by_package;
        fresh.deep_analyze_unknown_html = self.deep_analyze_unknown_html;
        fresh.various_package_enabled = self.various_package_enabled;
        fresh.various_package_limit =
            non_negative(&self.various_package_limit, "Various Files link limit")?;
        fresh.offline_package_enabled = self.offline_package_enabled;
        fresh.max_concurrent_downloads =
            positive(&self.max_concurrent, "Max concurrent downloads")?;
        fresh.max_chunks_per_download = positive(&self.max_chunks, "Max chunks per download")?;
        fresh.collision_policy = self.collision;
        fresh.extraction.auto_extract_enabled = self.auto_extract;
        fresh.extraction.passwords = self
            .passwords
            .lines()
            .map(str::trim)
            .filter(|p| !p.is_empty())
            .map(str::to_owned)
            .collect();
        fresh.dlc_key_service_url =
            parse_optional_http_url(&self.dlc_key_service_url, "DLC key service URL")?;
        fresh.clicknload_enabled = self.clicknload_enabled;
        fresh.folder_watch_enabled = self.folder_watch_enabled;
        let watch_dir = self.folder_watch_dir.trim();
        fresh.folder_watch_dir = if watch_dir.is_empty() {
            None
        } else {
            Some(watch_dir.to_owned())
        };
        fresh.hoster_rules =
            parse_hoster_rules(&self.hoster_rules).map_err(|e| format!("Hoster rules: {e}"))?;
        fresh.schedule = parse_schedule(&self.schedule).map_err(|e| format!("Scheduler: {e}"))?;
        fresh.proxies = parse_proxy_rules(&self.proxies).map_err(|e| format!("Proxies: {e}"))?;
        fresh.keep_awake_while_downloading = self.keep_awake_while_downloading;
        fresh.plugin_flags.retain(|f| f != PIXELDRAIN_OFFICIAL_FLAG);
        if !self.pixeldrain_proxy {
            fresh.plugin_flags.push(PIXELDRAIN_OFFICIAL_FLAG.to_owned());
        }
        fresh.pixeldrain_notice_seen = self.pixeldrain_notice_seen;
        if matches!(self.mode, ConnectionMode::Local) {
            fresh.api_bind = if self.api_enabled {
                let raw = self.api_bind.trim();
                let addr = raw.parse::<SocketAddr>().map_err(|_| {
                    "API bind address must be a valid host:port (e.g. 127.0.0.1:7313)".to_owned()
                })?;
                Some(addr)
            } else {
                None
            };
        }
        Ok(fresh)
    }
}

fn positive(value: &str, field: &str) -> Result<usize, String> {
    match value.trim().parse::<usize>() {
        Ok(n) if n >= 1 => Ok(n),
        _ => Err(format!("{field} must be a whole number of at least 1")),
    }
}

fn non_negative(value: &str, field: &str) -> Result<usize, String> {
    value
        .trim()
        .parse::<usize>()
        .map_err(|_| format!("{field} must be a whole number (0 or greater)"))
}

fn parse_optional_http_url(value: &str, field: &str) -> Result<Option<String>, String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    match url::Url::parse(trimmed) {
        Ok(parsed) if matches!(parsed.scheme(), "http" | "https") && parsed.has_host() => {
            Ok(Some(trimmed.to_owned()))
        }
        _ => Err(format!("{field} must be an http:// or https:// URL")),
    }
}

pub const fn collision_label(policy: CollisionPolicy) -> &'static str {
    match policy {
        CollisionPolicy::AutoRename => "Rename new file",
        CollisionPolicy::Skip => "Skip download",
        CollisionPolicy::Overwrite => "Overwrite",
    }
}

pub fn is_container(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| {
        CONTAINER_EXTENSIONS
            .iter()
            .any(|c| e.eq_ignore_ascii_case(c))
    })
}

pub fn format_bytes(bytes: u64) -> String {
    const UNITS: [&str; 4] = ["KiB", "MiB", "GiB", "TiB"];
    if bytes < 1024 {
        return format!("{bytes} B");
    }
    let mut unit = 0;
    let mut scaled = bytes;
    while scaled >= 1024 * 1024 && unit < UNITS.len() - 1 {
        scaled /= 1024;
        unit += 1;
    }
    let tenths = scaled * 10 / 1024;
    format!("{}.{} {}", tenths / 10, tenths % 10, UNITS[unit])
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

pub fn custom_limit(limit: Option<u64>) -> Option<String> {
    (!SPEED_PRESETS.contains(&limit)).then(|| format!("{} (custom)", limit_label(limit)))
}

pub fn first_run_download_dir(saved: &str, data_dir: &Path) -> Option<PathBuf> {
    (saved == AppConfig::default().default_download_dir)
        .then(|| dirs::download_dir().unwrap_or_else(|| data_dir.join("downloads")))
}

#[must_use]
pub fn account_cell(account: &AccountView, col: usize) -> String {
    match col {
        0 => account.hoster.clone(),
        1 => account.username.clone(),
        2 => if account.enabled { "Yes" } else { "No" }.to_owned(),
        3 => account.status.as_str().to_owned(),
        4 => match account.premium {
            Some(true) => "Yes".to_owned(),
            Some(false) => "No".to_owned(),
            None => String::new(),
        },
        5 => account.expires_at.map_or_else(String::new, format_epoch_ms),
        6 => account
            .traffic_left_bytes
            .map_or_else(String::new, format_bytes),
        7 => account.last_error.clone().unwrap_or_default(),
        _ => String::new(),
    }
}

#[must_use]
pub fn format_epoch_ms(ms: i64) -> String {
    let days = ms.div_euclid(86_400_000);
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + i64::from(m <= 2);
    format!("{year:04}-{m:02}-{d:02}")
}

pub fn validate_add_account<'a>(
    hoster: Option<&'a str>,
    username: &'a str,
    password: &'a str,
) -> Result<(&'a str, &'a str, &'a str), String> {
    let hoster = hoster
        .map(str::trim)
        .filter(|h| !h.is_empty())
        .ok_or_else(|| "Select a hoster first".to_owned())?;
    let username = username.trim();
    if username.is_empty() {
        return Err("Username must not be empty".to_owned());
    }
    if password.is_empty() {
        return Err("Password must not be empty".to_owned());
    }
    Ok((hoster, username, password))
}

#[must_use]
pub fn next_image_captcha(captchas: &[CaptchaRequest]) -> Option<&CaptchaRequest> {
    captchas
        .iter()
        .filter(|c| matches!(c.challenge, CaptchaChallenge::Image { .. }))
        .min_by(|a, b| {
            a.created_at
                .cmp(&b.created_at)
                .then_with(|| a.id.cmp(&b.id))
        })
}

#[must_use]
pub fn pending_token_captchas(captchas: &[CaptchaRequest]) -> (usize, Option<&CaptchaRequest>) {
    let mut count = 0usize;
    let mut oldest: Option<&CaptchaRequest> = None;
    for req in captchas {
        if !matches!(req.challenge, CaptchaChallenge::Token { .. }) {
            continue;
        }
        count += 1;
        let is_older = oldest.is_none_or(|cur| {
            (req.created_at, req.id.as_str()) < (cur.created_at, cur.id.as_str())
        });
        if is_older {
            oldest = Some(req);
        }
    }
    (count, oldest)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(id: &str, size: Option<u64>, done: u64, status: DownloadStatus) -> ItemRow {
        ItemRow {
            id: id.into(),
            name: id.into(),
            size,
            done,
            status: Some(status),
            ..ItemRow::default()
        }
    }

    fn group(key: &str, items: Vec<ItemRow>) -> Group {
        Group {
            key: key.into(),
            name: key.into(),
            items,
            ..Group::default()
        }
    }

    #[test]
    fn pixeldrain_notice_and_official_flag() {
        let config = AppConfig::default();
        let mut form = SettingsForm::from_config(&config);
        let links = "see https://www.Pixeldrain.com/u/AAAA\nhttps://x.example/b";
        assert!(pixeldrain_notice_due(links, &form, &[]));
        assert!(!pixeldrain_notice_due(
            "https://cdn.pixeldrain.eu.cc/AAAA",
            &form,
            &[]
        ));
        let account = AccountView {
            id: "a1".into(),
            hoster: "pixeldrain".into(),
            username: String::new(),
            enabled: true,
            status: fetchdeck_core::storage::AccountStatus::Valid,
            premium: None,
            expires_at: None,
            traffic_left_bytes: None,
            last_error: None,
            hosts: Vec::new(),
        };
        assert!(!pixeldrain_notice_due(links, &form, &[account]));

        form.pixeldrain_proxy = false;
        assert!(!pixeldrain_notice_due(links, &form, &[]));
        let merged = form.merge(config.clone()).expect("merge");
        assert_eq!(merged.plugin_flags, [PIXELDRAIN_OFFICIAL_FLAG]);
        assert!(!SettingsForm::from_config(&merged).pixeldrain_proxy);

        form.pixeldrain_proxy = true;
        form.pixeldrain_notice_seen = true;
        assert!(!pixeldrain_notice_due(links, &form, &[]));
        let merged = form.merge(merged).expect("merge");
        assert_eq!(merged.plugin_flags, Vec::<String>::new());
        assert!(merged.pixeldrain_notice_seen);
    }

    #[test]
    fn package_size_cell_shows_link_count() {
        let tree = sample();
        assert_eq!(tree.download_cell(0, 2), "[2] 200 B");
        assert_eq!(tree.grabber_cell(0, 2), "[2] 200 B");
        let unknown = group("p3", vec![item("d", None, 0, DownloadStatus::Queued)]);
        assert_eq!(unknown.size_label(), "[1]");
    }

    fn sample() -> Tree {
        let mut tree = Tree::default();
        tree.set_groups(
            vec![
                group(
                    "p1",
                    vec![
                        item("a", Some(100), 50, DownloadStatus::Running),
                        item("b", Some(100), 0, DownloadStatus::Queued),
                    ],
                ),
                group("p2", vec![item("c", Some(10), 0, DownloadStatus::Queued)]),
            ],
            None,
        );
        tree.expand_all();
        tree
    }

    #[test]
    fn row_ids_and_urls_cover_package_or_item() {
        use fetchdeck_core::linkgrabber::GrabbedLink;
        use fetchdeck_core::storage::{DownloadItemRecord, DownloadPackageRecord};

        let download = |id: &str| DownloadItemRecord {
            id: id.into(),
            package_id: "p1".into(),
            url: format!("https://h.example/{id}"),
            host: "h.example".into(),
            filename: format!("{id}.bin"),
            download_folder: None,
            final_size: None,
            status: DownloadStatus::Queued,
            priority: 0,
            enabled: true,
            auto_extract: None,
            checksum_spec: None,
            byte_map: None,
            retries: 0,
            last_error: None,
            created_at: 0,
            updated_at: 0,
        };
        let mut second = download("b");
        second.download_folder = Some("/custom".into());
        let packages = [PackageSnapshot {
            package: DownloadPackageRecord {
                id: "p1".into(),
                name: "pkg".into(),
                download_folder: "/dl".into(),
                comment: None,
                created_at: 0,
                sort_order: 0,
                passwords: Vec::new(),
            },
            items: vec![download("a"), second],
        }];
        let mut tree = Tree::default();
        tree.set_groups(download_groups(&packages), None);
        tree.expand_all();
        assert_eq!(tree.ids_at(0), ["a", "b"]);
        assert_eq!(
            tree.urls_at(0),
            ["https://h.example/a", "https://h.example/b"]
        );
        assert_eq!(tree.ids_at(2), ["b"]);
        assert_eq!(tree.urls_at(2), ["https://h.example/b"]);
        assert_eq!(tree.groups[0].items[0].folder, "/dl");
        assert_eq!(tree.groups[0].items[1].folder, "/custom");
        assert_eq!(tree.ids_at(9), Vec::<String>::new());

        let staged = [StagedLinkRecord {
            id: "s1".into(),
            package_name: "pkg".into(),
            download_folder: "/dl".into(),
            link: GrabbedLink::new(
                "https://h.example/x".into(),
                "h.example".into(),
                "x.bin".into(),
            ),
            created_at: 0,
        }];
        tree.set_groups(grabber_groups(&staged), None);
        tree.expand_all();
        assert_eq!(tree.ids_at(1), ["s1"]);
        assert_eq!(tree.urls_at(0), ["https://h.example/x"]);
    }

    #[test]
    fn events_route_to_rows_or_refresh() {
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
        assert_eq!(state.apply(&failed), Update::Rows);
        for status in [DownloadStatus::Completed, DownloadStatus::Skipped] {
            let done = CoreEvent::ItemState {
                item_id: "b".into(),
                status,
                error: None,
            };
            assert_eq!(state.apply(&done), Update::Refresh);
        }
        assert_eq!(state.last_error.as_deref(), Some("HTTP 404"));
        let progress = CoreEvent::ItemProgress {
            item_id: "a".into(),
            done: 1,
            total: None,
            speed: 1,
        };
        assert_eq!(state.apply(&progress), Update::Rows);
        assert_eq!(state.apply(&CoreEvent::DownloadsChanged), Update::Refresh);
        assert_eq!(state.apply(&CoreEvent::LinkGrabberChanged), Update::Refresh);
        assert_eq!(state.apply(&CoreEvent::CaptchaChanged), Update::Refresh);
        assert_eq!(state.apply(&CoreEvent::Resync), Update::Refresh);
    }

    #[test]
    fn next_image_captcha_picks_oldest_image_skipping_tokens_and_breaks_ties_by_id() {
        assert_eq!(next_image_captcha(&[]), None);

        let token = |id: &str, created_at: i64| CaptchaRequest {
            id: id.into(),
            plugin: "p".into(),
            challenge: CaptchaChallenge::Token {
                provider: "turnstile".into(),
                site_key: "k".into(),
                page_url: "https://example.invalid".into(),
            },
            created_at,
        };
        let image = |id: &str, created_at: i64| CaptchaRequest {
            id: id.into(),
            plugin: "p".into(),
            challenge: CaptchaChallenge::Image {
                mime: "image/png".into(),
                data_base64: "AAAA".into(),
                hint: None,
            },
            created_at,
        };

        assert_eq!(next_image_captcha(&[token("t1", 1)]), None);

        let list = vec![
            token("t-oldest", 1),
            image("img-later", 20),
            image("img-b", 10),
            image("img-a", 10),
        ];
        assert_eq!(
            next_image_captcha(&list).map(|r| r.id.as_str()),
            Some("img-a")
        );
    }

    #[test]
    fn rows_flatten_and_collapse_moves_selection() {
        let mut tree = sample();
        assert_eq!(tree.rows.len(), 5);
        assert_eq!(tree.toggle(0, Some(2)), Some(0));
        assert_eq!(
            tree.rows,
            vec![Row::Package(0), Row::Package(1), Row::Item(1, 0)]
        );
        assert_eq!(tree.toggle(0, Some(2)), Some(4));
        assert_eq!(tree.toggle(1, None), None);
        assert_eq!(tree.set_groups(sample().groups, Some(9)), Some(3));
        assert!(!tree.is_expanded(1));
        assert_eq!(tree.set_groups(Vec::new(), Some(0)), None);
        assert_eq!(tree.group_of(0).map(|g| g.key.as_str()), None);
    }

    #[test]
    fn selected_file_maps_to_its_package() {
        let tree = sample();
        assert_eq!(tree.group_of(4).map(|g| g.key.as_str()), Some("p2"));
        assert_eq!(tree.group_of(1).map(|g| g.key.as_str()), Some("p1"));
    }

    #[test]
    fn live_events_patch_rows_in_place() {
        let mut tree = sample();
        let progress = CoreEvent::ItemProgress {
            item_id: "b".into(),
            done: 25,
            total: Some(100),
            speed: 4096,
        };
        assert!(tree.apply(&progress));
        assert_eq!(tree.download_cell(2, PROGRESS_COL), "25%");
        assert_eq!(tree.download_cell(2, 4), "4 KiB/s");
        assert_eq!(tree.download_cell(0, PROGRESS_COL), "38%");
        let paused = CoreEvent::ItemState {
            item_id: "b".into(),
            status: DownloadStatus::Paused,
            error: None,
        };
        assert!(tree.apply(&paused));
        assert_eq!(tree.download_cell(2, 4), "");
        assert_eq!(tree.download_cell(2, 5), "paused");
        let unknown = CoreEvent::ItemProgress {
            item_id: "zz".into(),
            done: 1,
            total: None,
            speed: 1,
        };
        assert!(!tree.apply(&unknown));
        assert!(!tree.apply(&CoreEvent::DownloadsChanged));
    }

    #[test]
    fn progress_edge_cases() {
        let mut tree = Tree::default();
        tree.set_groups(
            vec![
                group(
                    "empty",
                    vec![item("z", Some(0), 0, DownloadStatus::Completed)],
                ),
                group(
                    "unknown",
                    vec![
                        item("u", None, 3 * 1024 * 1024, DownloadStatus::Running),
                        item("k", Some(10), 10, DownloadStatus::Running),
                    ],
                ),
            ],
            None,
        );
        tree.expand_all();
        assert_eq!(tree.progress(0), Some(1.0));
        assert_eq!(tree.progress(1), Some(1.0));
        assert_eq!(tree.progress(2), None);
        assert_eq!(tree.download_cell(2, PROGRESS_COL), "3.0 MiB");
        assert_eq!(tree.download_cell(4, PROGRESS_COL), "100%");
        assert!((ratio(0, 0)).abs() < f32::EPSILON);
        assert!((ratio(5, 3) - 1.0).abs() < f32::EPSILON);
    }

    #[test]
    fn paused_items_start_from_their_byte_map() {
        let snapshot = ByteRangeSnapshot {
            final_size: Some(100),
            marked_areas: vec![(0, 30), (50, 10)],
        };
        assert_eq!(marked_bytes(&snapshot), 40);
    }

    #[test]
    fn ten_thousand_rows_flatten_and_collapse() {
        let items = (0..10_000)
            .map(|i| item(&i.to_string(), Some(1), 0, DownloadStatus::Queued))
            .collect();
        let mut tree = Tree::default();
        tree.set_groups(vec![group("big", items)], None);
        assert_eq!(tree.rows.len(), 1);
        assert_eq!(tree.toggle(0, None), None);
        assert_eq!(tree.rows.len(), 10_001);
        assert_eq!(tree.download_cell(10_000, 0), "9999");
        assert_eq!(tree.toggle(0, Some(10_000)), Some(0));
        assert_eq!(tree.rows.len(), 1);
    }

    #[test]
    fn settings_merge_keeps_other_fields_and_validates() {
        let mut fresh = AppConfig {
            speed_limit_bytes_per_sec: Some(1024),
            clipboard_monitor_enabled: false,
            ..AppConfig::default()
        };
        fresh.extraction.smart_subfolder = false;
        let mut form = SettingsForm::from_config(&fresh);
        form.download_dir = " D:/Media ".into();
        form.max_concurrent = " 3 ".into();
        form.collision = CollisionPolicy::Skip;
        form.auto_extract = false;
        form.passwords = "one\n\n two \n".into();
        form.clicknload_enabled = false;
        form.folder_watch_enabled = true;
        form.folder_watch_dir = " D:/Watch ".into();
        form.hoster_rules =
            "example.com chunks=1 parallel=2\n# comment\nfiles.example.com parallel=1".into();
        form.schedule = "09:00 weekdays start\n17:30 daily speed=500k".into();
        form.proxies =
            "socks5://127.0.0.1:1080\nhttp://proxy.example:8080 files.example.com".into();
        form.keep_awake_while_downloading = false;
        let merged = form.merge(fresh.clone()).expect("valid form");
        assert_eq!(merged.default_download_dir, "D:/Media");
        assert_eq!(merged.max_concurrent_downloads, 3);
        assert_eq!(merged.collision_policy, CollisionPolicy::Skip);
        assert!(!merged.extraction.auto_extract_enabled);
        assert_eq!(merged.extraction.passwords, ["one", "two"]);
        assert_eq!(merged.speed_limit_bytes_per_sec, Some(1024));
        assert!(!merged.clipboard_monitor_enabled);
        assert!(!merged.clicknload_enabled);
        assert!(merged.folder_watch_enabled);
        assert_eq!(merged.folder_watch_dir.as_deref(), Some("D:/Watch"));
        assert_eq!(
            SettingsForm::from_config(&merged).hoster_rules,
            "example.com chunks=1 parallel=2\nfiles.example.com parallel=1"
        );
        assert_eq!(merged.schedule.len(), 2);
        assert_eq!(
            SettingsForm::from_config(&merged).schedule,
            "09:00 weekdays start\n17:30 daily speed=500k"
        );
        assert_eq!(
            SettingsForm::from_config(&merged).proxies,
            "socks5://127.0.0.1:1080\nhttp://proxy.example:8080 files.example.com"
        );
        assert!(!merged.extraction.smart_subfolder);
        assert_eq!(SettingsForm::from_config(&merged).passwords, "one\ntwo");
        assert!(!SettingsForm::from_config(&merged).clicknload_enabled);
        assert!(
            !SettingsForm::from_config(&merged).keep_awake_while_downloading,
            "the keep-awake checkbox round-trips"
        );
        assert!(SettingsForm::from_config(&merged).folder_watch_enabled);
        assert_eq!(
            SettingsForm::from_config(&merged).folder_watch_dir,
            "D:/Watch"
        );

        for (field, value) in [("chunks", "0"), ("chunks", "x"), ("dir", "  ")] {
            let mut bad = SettingsForm::from_config(&fresh);
            match field {
                "chunks" => bad.max_chunks = value.into(),
                _ => bad.download_dir = value.into(),
            }
            assert!(bad.merge(fresh.clone()).is_err(), "{field}={value:?}");
        }

        let mut bad = SettingsForm::from_config(&fresh);
        bad.hoster_rules = "example.com chunks=0".into();
        assert_eq!(
            bad.merge(fresh.clone()).expect_err("bad rule"),
            "Hoster rules: line 1: chunks must be a number ≥ 1"
        );

        let mut bad = SettingsForm::from_config(&fresh);
        bad.proxies = "ftp://proxy.example:21".into();
        assert_eq!(
            bad.merge(fresh.clone()).expect_err("bad proxy"),
            "Proxies: line 1: unsupported proxy scheme 'ftp'"
        );

        let mut bad = SettingsForm::from_config(&fresh);
        bad.schedule = "09:00 start\n25:00 pause".into();
        assert_eq!(
            bad.merge(fresh.clone()).expect_err("bad schedule"),
            "Scheduler: line 2: invalid time '25:00'"
        );
    }

    #[test]
    fn settings_merge_round_trips_and_validates_dlc_key_service_url() {
        let fresh = AppConfig::default();
        let mut form = SettingsForm::from_config(&fresh);
        assert_eq!(form.dlc_key_service_url, "");

        form.dlc_key_service_url = "  https://dlc.example.org/service  ".into();
        let merged = form.merge(fresh.clone()).expect("valid https url");
        assert_eq!(
            merged.dlc_key_service_url.as_deref(),
            Some("https://dlc.example.org/service")
        );
        assert_eq!(
            SettingsForm::from_config(&merged).dlc_key_service_url,
            "https://dlc.example.org/service"
        );

        form.dlc_key_service_url = "http://127.0.0.1:8080/dlc-key".into();
        let merged = form.merge(merged).expect("valid http url");
        assert_eq!(
            merged.dlc_key_service_url.as_deref(),
            Some("http://127.0.0.1:8080/dlc-key")
        );

        form.dlc_key_service_url = "   ".into();
        let cleared = form.merge(merged).expect("blank clears url");
        assert_eq!(cleared.dlc_key_service_url, None);
        assert_eq!(SettingsForm::from_config(&cleared).dlc_key_service_url, "");

        for invalid in [
            "not a url",
            "ftp://example.org/dlc",
            "file:///tmp/dlc",
            "http://",
        ] {
            let mut bad = SettingsForm::from_config(&fresh);
            bad.dlc_key_service_url = invalid.into();
            assert!(
                bad.merge(fresh.clone()).is_err(),
                "expected err for {invalid:?}"
            );
        }
    }

    #[test]
    fn remote_mode_and_api_bind_settings() {
        let local_form = SettingsForm::from_config(&AppConfig::default());
        assert!(local_form.can_browse_download_dir());
        assert!(local_form.show_api_settings());
        assert!(!local_form.api_enabled);
        assert_eq!(local_form.api_bind, DEFAULT_API_BIND);

        let remote_form = SettingsForm::from_config(&AppConfig::default()).with_remote(true);
        assert!(!remote_form.can_browse_download_dir());
        assert!(!remote_form.show_api_settings());

        let mut enabled = local_form.clone();
        enabled.api_enabled = true;
        enabled.api_bind = " 127.0.0.1:7313 ".into();
        let merged = enabled.merge(AppConfig::default()).expect("valid api_bind");
        let expected: SocketAddr = "127.0.0.1:7313".parse().expect("addr");
        assert_eq!(merged.api_bind, Some(expected));

        let mut disabled = SettingsForm::from_config(&merged);
        assert!(disabled.api_enabled);
        assert_eq!(disabled.api_bind, "127.0.0.1:7313");
        disabled.api_enabled = false;
        disabled.api_bind = "not-a-socket".into();
        let cleared = disabled.merge(merged.clone()).expect("unchecked clears");
        assert_eq!(cleared.api_bind, None);

        let mut bad = local_form;
        bad.api_enabled = true;
        bad.api_bind = "not-a-socket".into();
        assert!(bad.merge(AppConfig::default()).is_err());

        let mut remote_bad = SettingsForm::from_config(&merged).with_remote(true);
        remote_bad.api_enabled = true;
        remote_bad.api_bind = "not-a-socket".into();
        let kept = remote_bad
            .merge(merged.clone())
            .expect("remote mode ignores api_bind");
        assert_eq!(kept.api_bind, Some(expected));
    }

    #[test]
    fn containers_and_sizes() {
        assert!(is_container(Path::new("a/b.DLC")));
        assert!(is_container(Path::new("x.rsdf")));
        assert!(!is_container(Path::new("movie.mkv")));
        assert!(!is_container(Path::new("ccf")));
        assert_eq!(format_bytes(512), "512 B");
        assert_eq!(format_bytes(1536), "1.5 KiB");
        assert_eq!(format_bytes(5 * 1024 * 1024 * 1024), "5.0 GiB");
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

    #[test]
    fn accounts_view_model_formats_cells_validates_and_refreshes() {
        use fetchdeck_core::storage::AccountStatus;

        let mut shell = ShellState::default();
        assert_eq!(shell.apply(&CoreEvent::AccountsChanged), Update::Refresh);

        let view = AccountView {
            id: "a1".into(),
            hoster: "test.account-hoster".into(),
            username: "alice".into(),
            enabled: true,
            status: AccountStatus::Valid,
            premium: Some(true),
            expires_at: Some(1_735_689_600_000),
            traffic_left_bytes: Some(2 * 1024 * 1024),
            last_error: None,
            hosts: Vec::new(),
        };
        assert_eq!(account_cell(&view, 0), "test.account-hoster");
        assert_eq!(account_cell(&view, 1), "alice");
        assert_eq!(account_cell(&view, 2), "Yes");
        assert_eq!(account_cell(&view, 3), "valid");
        assert_eq!(account_cell(&view, 4), "Yes");
        assert_eq!(account_cell(&view, 5), "2025-01-01");
        assert_eq!(account_cell(&view, 6), "2.0 MiB");
        assert_eq!(account_cell(&view, 7), "");

        assert!(validate_add_account(None, "alice", "pw").is_err());
        assert!(validate_add_account(Some("h"), "  ", "pw").is_err());
        assert!(validate_add_account(Some("h"), "alice", "").is_err());
        assert_eq!(
            validate_add_account(Some(" h "), " alice ", "pw"),
            Ok(("h", "alice", "pw"))
        );
    }

    #[test]
    fn properties_form_validates_and_preserves_extra_passwords() {
        let mut form = PropertiesForm {
            title: "File Properties: clip.mp4".into(),
            is_file: true,
            package_name: " MyPkg ".into(),
            filename: " clip.mp4 ".into(),
            download_folder: " /downloads ".into(),
            archive_password: "secret1".into(),
            original_passwords: vec!["secret1".into(), "secret2".into()],
            auto_extract: Some(false),
        };
        let unchanged = form.to_update().expect("valid");
        assert_eq!(unchanged.package_name, "MyPkg");
        assert_eq!(unchanged.download_folder, "/downloads");
        assert_eq!(unchanged.filename.as_deref(), Some("clip.mp4"));
        assert_eq!(unchanged.passwords, ["secret1", "secret2"]);
        assert_eq!(unchanged.auto_extract, Some(false));

        form.archive_password = "newpw".into();
        assert_eq!(form.to_update().expect("valid").passwords, ["newpw"]);

        form.archive_password = "   ".into();
        assert_eq!(
            form.to_update().expect("valid").passwords,
            Vec::<String>::new()
        );

        form.filename = "../escape.mp4".into();
        assert!(form.to_update().is_err());

        form.is_file = false;
        assert_eq!(
            form.to_update().expect("package ignores filename").filename,
            None
        );

        form.package_name = " ".into();
        assert!(form.to_update().is_err());
    }

    #[test]
    fn tree_targets_cover_package_and_file_rows() {
        let mut tree = Tree::default();
        let pkg = Group {
            key: "pkg-1".into(),
            name: "Album".into(),
            folder: "/dl".into(),
            passwords: vec!["pw".into()],
            created_at: 0,
            items: vec![
                ItemRow {
                    id: "i1".into(),
                    name: "a.mp4".into(),
                    folder: "/dl".into(),
                    auto_extract: Some(true),
                    ..ItemRow::default()
                },
                ItemRow {
                    id: "i2".into(),
                    name: "b.mp4".into(),
                    folder: "/dl".into(),
                    auto_extract: Some(true),
                    ..ItemRow::default()
                },
            ],
        };
        tree.set_groups(vec![pkg], None);
        tree.expand_all();

        let (pkg_target, pkg_form) = tree.download_target(0).expect("package row");
        assert_eq!(
            pkg_target,
            PropertiesTarget::DownloadPackage {
                package_id: "pkg-1".into()
            }
        );
        assert!(!pkg_form.is_file);
        assert_eq!(pkg_form.auto_extract, Some(true));
        assert_eq!(pkg_form.archive_password, "pw");

        let (item_target, item_form) = tree.download_target(1).expect("item row");
        assert_eq!(
            item_target,
            PropertiesTarget::DownloadItem {
                package_id: "pkg-1".into(),
                item_id: "i1".into(),
            }
        );
        assert!(item_form.is_file);
        assert_eq!(item_form.filename, "a.mp4");
        assert_eq!(tree.all_item_ids(), ["i1", "i2"]);
    }

    #[test]
    fn tree_query_filters_packages_and_links() {
        let mut tree = Tree::new(false);
        let mut links = group(
            "Movies",
            vec![
                item("a.mkv", None, 0, DownloadStatus::Queued),
                item("b.zip", None, 0, DownloadStatus::Queued),
            ],
        );
        links.items[1].host = "rapid.example".into();
        let other = group("Docs", vec![item("c.pdf", None, 0, DownloadStatus::Queued)]);
        tree.set_groups(vec![links, other], None);

        tree.set_query("  RAPID ");
        assert_eq!(tree.rows, [Row::Package(0), Row::Item(0, 0)]);
        assert_eq!(tree.match_counts(), Some((1, 3)));
        tree.select_all();
        assert_eq!(
            tree.selected_remove_split(),
            (Vec::new(), vec!["b.zip".to_owned()])
        );

        tree.set_query("movies");
        assert_eq!(tree.rows, [Row::Package(0)]);
        tree.select_all();
        assert_eq!(tree.selected_remove_split().0, ["Movies"]);

        tree.set_query("");
        assert_eq!(tree.rows.len(), 2);
        assert_eq!(tree.match_counts(), None);
    }

    #[test]
    fn tree_sorting_sorts_packages_and_items_and_restores_default() {
        let mut tree = Tree::new(false);
        let mk_item = |id: &str, name: &str, size: u64, online: Availability| ItemRow {
            id: id.into(),
            name: name.into(),
            size: Some(size),
            online,
            ..ItemRow::default()
        };
        let groups = vec![
            Group {
                key: "zeta".into(),
                name: "Zeta".into(),
                items: vec![
                    mk_item("z2", "b.mp4", 10, Availability::Online),
                    mk_item(
                        "z1",
                        "a.mp4",
                        50,
                        Availability::Offline { status: Some(404) },
                    ),
                ],
                ..Group::default()
            },
            Group {
                key: "alpha".into(),
                name: "Alpha".into(),
                items: vec![mk_item("a1", "c.mp4", 100, Availability::Online)],
                ..Group::default()
            },
        ];
        tree.set_groups(groups.clone(), None);
        assert_eq!(tree.groups[0].key, "zeta");

        tree.set_sort(Some(SortSpec {
            col: 0,
            dir: SortDir::Asc,
        }));
        assert_eq!(tree.groups[0].key, "alpha");
        assert_eq!(tree.groups[1].key, "zeta");
        assert_eq!(tree.groups[1].items[0].name, "a.mp4");

        tree.set_sort(Some(SortSpec {
            col: 2,
            dir: SortDir::Desc,
        }));
        assert_eq!(tree.groups[0].key, "alpha");
        assert_eq!(tree.groups[1].items[0].size, Some(50));

        tree.set_groups(groups, None);
        assert_eq!(tree.groups[0].key, "alpha");

        tree.clear_sort();
        assert_eq!(tree.groups[0].key, "zeta");
        assert_eq!(tree.groups[0].items[0].name, "b.mp4");
    }

    #[test]
    fn tree_multi_selection_arrows_and_package_reorder() {
        let mut tree = sample();
        tree.select_only(1);
        assert_eq!(tree.selected_rows(), [1]);
        assert_eq!(tree.selected_ids(), ["a"]);

        assert_eq!(tree.step_range(MoveTarget::Down), Some(2));
        assert_eq!(tree.selected_rows(), [1, 2]);
        assert_eq!(tree.selected_ids(), ["a", "b"]);

        assert_eq!(tree.move_lead(2), Some(4));
        assert_eq!(tree.lead_row(), Some(4));
        assert_eq!(tree.selected_rows(), [1, 2]);
        assert_eq!(tree.toggle_lead(), Some((4, true)));
        assert_eq!(tree.selected_rows(), [1, 2, 4]);
        assert_eq!(
            tree.selected_remove_split(),
            (
                Vec::<String>::new(),
                vec!["a".into(), "b".into(), "c".into()]
            )
        );

        assert_eq!(tree.collapse_or_parent(), Some(3));
        assert_eq!(tree.selected_rows(), [3]);
        assert_eq!(tree.collapse_or_parent(), Some(3));
        assert!(!tree.is_expanded(1));
        assert_eq!(tree.expand_selected(), Some(3));
        assert!(tree.is_expanded(1));

        assert_eq!(
            tree.reordered_package_keys(Reorder::Up),
            Some(vec!["p2".into(), "p1".into()])
        );
        tree.select_only(0);
        assert_eq!(tree.reordered_package_keys(Reorder::Up), None);
        assert_eq!(
            tree.reordered_package_keys(Reorder::Bottom),
            Some(vec!["p2".into(), "p1".into()])
        );

        tree.select_all();
        assert_eq!(tree.selected_rows(), [0, 1, 2, 3, 4]);
    }

    #[test]
    fn alt_arrows_move_files_inside_their_package() {
        let mut tree = sample();
        tree.select_only(2);
        assert_eq!(
            tree.reordered_item_ids(Reorder::Up),
            Some(vec!["b".into(), "a".into()])
        );
        assert_eq!(tree.reordered_item_ids(Reorder::Down), Some(Vec::new()));
        tree.select_only(4);
        assert_eq!(tree.reordered_item_ids(Reorder::Top), Some(Vec::new()));
        tree.select_only(3);
        assert_eq!(tree.reordered_item_ids(Reorder::Up), None);
    }

    #[test]
    fn group_hosts_availability_and_resolved_folder_preview() {
        let mut tree = Tree::new(false);
        let pkg = Group {
            key: "Album".into(),
            name: "Album".into(),
            folder: "/dl/<fd:packagename>".into(),
            items: vec![
                ItemRow {
                    id: "1".into(),
                    name: "a.mp4".into(),
                    host: "bunkr.cr".into(),
                    online: Availability::Online,
                    folder: "/dl/<fd:packagename>".into(),
                    ..ItemRow::default()
                },
                ItemRow {
                    id: "2".into(),
                    name: "b.mp4".into(),
                    host: "gofile.io".into(),
                    online: Availability::Offline { status: Some(404) },
                    folder: "/dl/<fd:packagename>".into(),
                    ..ItemRow::default()
                },
                ItemRow {
                    id: "3".into(),
                    name: "c.mp4".into(),
                    host: "bunkr.cr".into(),
                    online: Availability::Online,
                    folder: "/dl/<fd:packagename>".into(),
                    ..ItemRow::default()
                },
            ],
            ..Group::default()
        };
        assert_eq!(pkg.unique_hosts(), ["bunkr.cr", "gofile.io"]);
        assert_eq!(pkg.availability_counts(), (2, 1, 3));

        tree.set_groups(vec![pkg], None);
        tree.expand_all();
        assert_eq!(tree.grabber_cell(0, 3), "2/3 online");
        assert_eq!(tree.grabber_cell(0, 4), "/dl/Album");
        assert_eq!(tree.grabber_cell(1, 4), "/dl/Album");

        let mut form = SettingsForm::from_config(&AppConfig::default());
        assert!(!form.subfolder_by_package);
        assert!(form.deep_analyze_unknown_html);
        assert!(form.various_package_enabled);
        assert_eq!(form.various_package_limit, "1");
        assert!(form.offline_package_enabled);
        form.subfolder_by_package = true;
        form.deep_analyze_unknown_html = false;
        form.various_package_enabled = false;
        form.various_package_limit = "0".to_owned();
        form.offline_package_enabled = false;
        let merged = form.merge(AppConfig::default()).expect("merge");
        assert!(merged.subfolder_by_package);
        assert!(!merged.deep_analyze_unknown_html);
        assert!(!merged.various_package_enabled);
        assert_eq!(merged.various_package_limit, 0);
        assert!(!merged.offline_package_enabled);

        form.various_package_limit = "-1".to_owned();
        assert!(form.merge(AppConfig::default()).is_err());
    }

    #[test]
    fn grabber_views_filters_counts_master_toggles_and_prunes() {
        use fetchdeck_core::linkgrabber::GrabbedLink;

        let mk = |id: &str, pkg: &str, host: &str, name: &str| StagedLinkRecord {
            id: id.into(),
            package_name: pkg.into(),
            download_folder: "/dl".into(),
            link: GrabbedLink::new(format!("https://{host}/{name}"), host.into(), name.into()),
            created_at: 0,
        };
        let staged = vec![
            mk("1", "P1", "bunkr.si", "a.mp4"),
            mk("2", "P1", "gofile.io", "b.mp4"),
            mk("3", "P2", "bunkr.si", "c.zip"),
        ];
        let mut views = GrabberViews::default();
        assert_eq!(
            GrabberViews::file_type_counts(&staged),
            vec![(FileType::Archive, 1), (FileType::Video, 2)]
        );
        assert_eq!(
            GrabberViews::hoster_counts(&staged),
            vec![("bunkr.si".to_owned(), 2), ("gofile.io".to_owned(), 1)]
        );

        views.set_hoster_visible("gofile.io", false);
        let vis = views.visible_links(&staged);
        assert_eq!(
            vis.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(),
            ["1", "3"]
        );

        views.set_type_visible(FileType::Archive, false);
        let vis = views.visible_links(&staged);
        assert_eq!(vis.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), ["1"]);
        let groups = grabber_groups(&vis);
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].key, "P1");

        views.file_types_enabled = false;
        let vis = views.visible_links(&staged);
        assert_eq!(
            vis.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(),
            ["1", "3"]
        );

        let subset = vec![staged[0].clone()];
        views.prune(&subset);
        assert!(views.is_hoster_visible("gofile.io"));
        assert!(views.is_type_visible(FileType::Archive));
    }

    #[test]
    fn eta_uses_remaining_bytes_over_speed() {
        let mut running = item("a", Some(1000), 400, DownloadStatus::Running);
        running.speed = 100;
        assert_eq!(running.eta(), Some(6));
        let idle = item("b", Some(1000), 0, DownloadStatus::Queued);
        assert_eq!(idle.eta(), None);
        let mut unknown = item("c", None, 10, DownloadStatus::Running);
        unknown.speed = 5;
        assert_eq!(unknown.eta(), None);
        let mut done = item("d", Some(10), 10, DownloadStatus::Completed);
        done.speed = 5;
        assert_eq!(done.eta(), None);
        let pkg = group("p", vec![running, idle]);
        assert_eq!(pkg.eta(), Some(16));
        assert_eq!(pkg.loaded(), 400);
        assert_eq!(format_eta(16), "16s");
        assert_eq!(format_eta(3725), "1h 02m");
    }

    #[test]
    fn column_visibility_maps_shown_to_logical_and_keeps_name() {
        let mut hidden = vec!["Priority".to_owned()];
        assert_eq!(
            visible_columns(&GRABBER_COLUMNS, &hidden),
            [0, 1, 2, 3, 4, 6]
        );
        toggle_column(&mut hidden, "Host");
        assert_eq!(visible_columns(&GRABBER_COLUMNS, &hidden), [0, 2, 3, 4, 6]);
        toggle_column(&mut hidden, "Priority");
        assert_eq!(hidden, ["Host"]);
        toggle_column(&mut hidden, "Name");
        assert_eq!(hidden, ["Host"]);
        hidden.push("Name".to_owned());
        assert_eq!(
            visible_columns(&GRABBER_COLUMNS, &hidden),
            [0, 2, 3, 4, 5, 6]
        );
    }

    #[test]
    fn sorts_downloads_by_loaded_bytes() {
        let mut tree = sample();
        tree.set_sort(Some(SortSpec {
            col: 7,
            dir: SortDir::Desc,
        }));
        assert_eq!(tree.groups[0].key, "p1");
        assert_eq!(tree.groups[0].items[0].id, "a");
        tree.set_sort(Some(SortSpec {
            col: 7,
            dir: SortDir::Asc,
        }));
        assert_eq!(tree.groups[0].key, "p2");
        assert_eq!(tree.groups[1].items[0].id, "b");
        assert_eq!(tree.download_cell(0, 7), "0 B");
    }

    #[test]
    fn crawler_status_formats_labels_and_updates_shell_state() {
        let mut state = ShellState::default();
        assert_eq!(crawler_label(&state.crawler), None);
        assert_eq!(tab_labels(&state.crawler)[LINKGRABBER_TAB], "LinkGrabber");

        let status = CrawlerStatus {
            active: true,
            phase: Some(CrawlPhase::Expanding),
            done: 2,
            total: 5,
            queued: 1,
        };
        assert_eq!(
            state.apply(&CoreEvent::CrawlerStatus(status.clone())),
            Update::Redraw
        );
        assert_eq!(state.crawler, status);
        assert_eq!(
            crawler_label(&state.crawler).as_deref(),
            Some("Crawling: expanding 2/5… (+1 queued)")
        );
        assert_eq!(
            tab_labels(&state.crawler)[LINKGRABBER_TAB],
            "LinkGrabber · Crawling"
        );

        let checking = CrawlerStatus {
            active: true,
            phase: Some(CrawlPhase::Checking),
            done: 12,
            total: 40,
            queued: 0,
        };
        assert_eq!(
            crawler_label(&checking).as_deref(),
            Some("Crawling: checking 12/40…")
        );

        let decoding = CrawlerStatus {
            active: true,
            phase: Some(CrawlPhase::Decoding),
            done: 0,
            total: 0,
            queued: 0,
        };
        assert_eq!(
            crawler_label(&decoding).as_deref(),
            Some("Crawling: decoding container…")
        );
    }

    #[test]
    fn overview_aggregates_all_rows_and_multi_package_selection() {
        let mut tree = Tree::new(false);
        let groups = vec![
            Group {
                key: "pkg-a".into(),
                name: "Pkg A".into(),
                items: vec![
                    ItemRow {
                        id: "a1".into(),
                        host: "host1.example".into(),
                        size: Some(1_024),
                        online: Availability::Online,
                        ..ItemRow::default()
                    },
                    ItemRow {
                        id: "a2".into(),
                        host: "host1.example".into(),
                        size: Some(2_048),
                        online: Availability::Offline { status: Some(404) },
                        ..ItemRow::default()
                    },
                ],
                ..Group::default()
            },
            Group {
                key: "pkg-b".into(),
                name: "Pkg B".into(),
                items: vec![ItemRow {
                    id: "b1".into(),
                    host: "host2.example".into(),
                    size: None,
                    online: Availability::Unknown,
                    ..ItemRow::default()
                }],
                ..Group::default()
            },
            Group {
                key: "pkg-c".into(),
                name: "Pkg C".into(),
                items: vec![ItemRow {
                    id: "c1".into(),
                    host: "host3.example".into(),
                    size: Some(4_096),
                    online: Availability::Online,
                    ..ItemRow::default()
                }],
                ..Group::default()
            },
        ];
        tree.set_groups(groups, None);

        let all = tree.overview();
        assert!(!all.selected);
        assert_eq!(all.packages, 3);
        assert_eq!(all.links, 4);
        assert_eq!(all.hosters, 3);
        assert_eq!(all.total_bytes, 7_168);
        assert_eq!(all.unknown_size_links, 1);
        assert_eq!(all.total_bytes_label(), "~7.0 KiB");
        assert_eq!(all.online, 2);
        assert_eq!(all.offline, 1);
        assert_eq!(all.unknown_status, 1);

        tree.select_only(0);
        tree.step_range(MoveTarget::Down);
        let range = tree.overview();
        assert!(range.selected);
        assert_eq!(range.packages, 2);
        assert_eq!(range.links, 3);
        assert_eq!(range.hosters, 2);
        assert_eq!(range.total_bytes, 3_072);
        assert_eq!(range.unknown_size_links, 1);
        assert_eq!(range.online, 1);
        assert_eq!(range.offline, 1);
        assert_eq!(range.unknown_status, 1);

        tree.toggle(0, None);
        tree.select_only(0);
        tree.toggle_row(1);
        let dedup = tree.overview();
        assert!(dedup.selected);
        assert_eq!(dedup.packages, 1);
        assert_eq!(dedup.links, 2);
        assert_eq!(dedup.total_bytes, 3_072);
        assert_eq!(dedup.unknown_size_links, 0);
        assert_eq!(dedup.total_bytes_label(), "3.0 KiB");

        tree.select_only(1);
        let single = tree.overview();
        assert!(single.selected);
        assert_eq!(single.packages, 1);
        assert_eq!(single.links, 1);
        assert_eq!(single.total_bytes, 1_024);
    }

    #[test]
    fn overview_computes_downloads_progress_speed_and_eta() {
        let mut tree = Tree::new(true);
        let groups = vec![Group {
            key: "dl-1".into(),
            name: "DL 1".into(),
            items: vec![
                ItemRow {
                    id: "f1".into(),
                    host: "cdn.example".into(),
                    size: Some(1_000),
                    done: 1_000,
                    speed: 0,
                    status: Some(DownloadStatus::Completed),
                    ..ItemRow::default()
                },
                ItemRow {
                    id: "f2".into(),
                    host: "cdn.example".into(),
                    size: Some(1_000),
                    done: 400,
                    speed: 100,
                    status: Some(DownloadStatus::Running),
                    ..ItemRow::default()
                },
            ],
            ..Group::default()
        }];
        tree.set_groups(groups, None);

        let stats = tree.overview();
        assert_eq!(stats.total_bytes, 2_000);
        assert_eq!(stats.loaded_bytes, 1_400);
        assert_eq!(stats.remaining_bytes, 600);
        assert_eq!(stats.speed, 100);
        assert_eq!(stats.eta, Some(6));
        assert_eq!(stats.eta_label(), "6s");

        let mut unknown_tree = Tree::new(true);
        unknown_tree.set_groups(
            vec![Group {
                key: "u".into(),
                name: "Unknown".into(),
                items: vec![ItemRow {
                    id: "u1".into(),
                    size: None,
                    done: 500,
                    speed: 50,
                    status: Some(DownloadStatus::Running),
                    ..ItemRow::default()
                }],
                ..Group::default()
            }],
            None,
        );
        let u = unknown_tree.overview();
        assert_eq!(u.total_bytes_label(), "—");
        assert_eq!(u.remaining_bytes_label(), "—");
        assert_eq!(u.eta, None);
        assert_eq!(u.eta_label(), "—");
    }

    #[test]
    fn packages_default_folded_and_persist_expanded_keys() {
        let groups = vec![
            group(
                "p1",
                vec![
                    item("a", Some(10), 0, DownloadStatus::Queued),
                    item("b", Some(10), 0, DownloadStatus::Queued),
                ],
            ),
            group("p2", vec![item("c", Some(10), 0, DownloadStatus::Queued)]),
        ];
        let mut tree = Tree::new(true);
        tree.set_groups(groups.clone(), None);
        assert!(!tree.is_expanded(0));
        assert!(!tree.is_expanded(1));
        assert_eq!(tree.rows, vec![Row::Package(0), Row::Package(1)]);
        assert_eq!(tree.expanded_keys(), Vec::<String>::new());

        let mut restored = Tree::with_expanded(true, ["p2".to_owned()]);
        restored.set_groups(groups.clone(), None);
        assert!(!restored.is_expanded(0));
        assert!(restored.is_expanded(1));
        assert_eq!(
            restored.rows,
            vec![Row::Package(0), Row::Package(1), Row::Item(1, 0)]
        );

        restored.set_groups(vec![groups[0].clone()], None);
        assert_eq!(restored.expanded_keys(), ["p2"]);
        restored.set_groups(groups.clone(), None);
        assert!(restored.is_expanded(1));

        restored.expand_all();
        assert_eq!(restored.expanded_keys(), ["p1", "p2"]);
        assert_eq!(restored.rows.len(), 5);

        restored.select_only(1);
        restored.collapse_all();
        assert_eq!(restored.expanded_keys(), Vec::<String>::new());
        assert_eq!(restored.rows, vec![Row::Package(0), Row::Package(1)]);
        assert_eq!(restored.selected_rows(), [0]);

        restored.expand_keys(["p1".to_owned(), "gone".to_owned()]);
        assert!(restored.rename_expanded_key("p1", "p1-renamed".to_owned()));
        assert!(!restored.rename_expanded_key("missing", "x".to_owned()));
        let valid: HashSet<String> = ["p1-renamed".to_owned(), "p2".to_owned()]
            .into_iter()
            .collect();
        assert!(restored.prune_expanded(&valid));
        assert_eq!(restored.expanded_keys(), ["p1-renamed"]);
        assert!(!restored.prune_expanded(&valid));
    }
}
