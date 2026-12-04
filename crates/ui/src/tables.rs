use std::path::{Path, PathBuf};

use fetchdeck_core::linkgrabber::Availability;
use fetchdeck_core::storage::AccountView;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::menu::{ContextMenuExt, PopupMenu, PopupMenuItem};
use gpui_kit::component::progress::Progress;
use gpui_kit::component::table::{Column, ColumnSort, TableDelegate, TableState};
use gpui_kit::component::theme::ActiveTheme;
use gpui_kit::component::{Icon, IconName, Sizable, h_flex};
use gpui_kit::{
    AnyElement, App, ClickEvent, Context, Div, Focusable, Hsla, InteractiveElement, IntoElement,
    ParentElement, SharedString, Stateful, StatefulInteractiveElement, Styled, WeakEntity, Window,
    div, px,
};

use crate::favicons::{FaviconMap, host_icon};
use crate::shell::Shell;
use crate::state::{
    ACCOUNT_COLUMNS, DOWNLOAD_COLUMNS, GRABBER_COLUMNS, PROGRESS_COL, Row, SortDir, SortSpec, Tree,
    account_cell, toggle_column, visible_columns,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Downloads,
    Grabber,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RowAction {
    Start,
    Pause,
    Remove,
    RemoveWithFiles,
    RemoveFinished,
    OpenFolder,
    CopyUrls,
    Confirm,
    ConfirmAndStart,
    RemoveStaged,
    ClearGrabber,
    ExpandAll,
    CollapseAll,
}

#[derive(Debug, Clone)]
pub struct Target {
    pub packages: Vec<String>,
    pub remove_packages: Vec<String>,
    pub remove_items: Vec<String>,
    pub ids: Vec<String>,
    pub urls: Vec<String>,
    pub path: Option<PathBuf>,
    pub item: bool,
}

pub struct TreeTable {
    pub tree: Tree,
    pub own_select_events: usize,
    kind: Kind,
    remote: bool,
    favicons: FaviconMap,
    shell: WeakEntity<Shell>,
    hidden: Vec<String>,
    visible: Vec<usize>,
}

impl TreeTable {
    pub fn take_own_select_event(&mut self) -> bool {
        let own = self.own_select_events > 0;
        self.own_select_events = self.own_select_events.saturating_sub(1);
        own
    }

    pub fn new(
        kind: Kind,
        remote: bool,
        hidden: Vec<String>,
        expanded: Vec<String>,
        favicons: FaviconMap,
        shell: WeakEntity<Shell>,
    ) -> Self {
        Self {
            tree: Tree::with_expanded(kind == Kind::Downloads, expanded),
            own_select_events: 0,
            kind,
            remote,
            favicons,
            shell,
            visible: visible_columns(columns_of(kind), &hidden),
            hidden,
        }
    }

    fn toggle_column(&mut self, name: &str) -> Vec<String> {
        toggle_column(&mut self.hidden, name);
        self.visible = visible_columns(self.columns(), &self.hidden);
        self.hidden.clone()
    }

    fn logical(&self, col_ix: usize) -> usize {
        self.visible.get(col_ix).copied().unwrap_or(col_ix)
    }

    pub fn target(&self, row: usize) -> Option<Target> {
        let group = self.tree.group_of(row)?;
        let item = match self.tree.rows.get(row)? {
            Row::Item(g, i) => self.tree.groups.get(*g)?.items.get(*i),
            Row::Package(_) => None,
        };
        let path = match item {
            Some(item) => Some(Path::new(&item.folder).join(&item.name)),
            None => group.items.first().map(|i| PathBuf::from(&i.folder)),
        };
        let ids = self.tree.ids_at(row);
        let (remove_packages, remove_items) = if item.is_some() || self.tree.is_trimmed(&group.key)
        {
            (Vec::new(), ids.clone())
        } else {
            (vec![group.key.clone()], Vec::new())
        };
        Some(Target {
            packages: vec![group.key.clone()],
            remove_packages,
            remove_items,
            ids,
            urls: self.tree.urls_at(row),
            path,
            item: item.is_some(),
        })
    }

    pub fn target_for_selection(&self) -> Option<Target> {
        let rows = self.tree.selected_rows();
        if rows.len() <= 1 {
            let row = rows.first().copied().or_else(|| self.tree.lead_row())?;
            return self.target(row);
        }
        let (remove_packages, remove_items) = self.tree.selected_remove_split();
        let lead = self.tree.lead_row().unwrap_or(rows[0]);
        let path = self.target(lead).and_then(|t| t.path);
        let item = matches!(self.tree.rows.get(lead), Some(Row::Item(..)));
        Some(Target {
            packages: self.tree.selected_package_keys(),
            remove_packages,
            remove_items,
            ids: self.tree.selected_ids(),
            urls: self.tree.selected_urls(),
            path,
            item,
        })
    }

    fn actions(&self) -> Vec<(&'static str, RowAction)> {
        const ADD_AND_START: &str = if cfg!(target_os = "macos") {
            "Add and start (Cmd+Enter)"
        } else {
            "Add and start (Ctrl+Enter)"
        };
        const START_SELECTED: &str = if cfg!(target_os = "macos") {
            "Start (Cmd+Enter)"
        } else {
            "Start (Ctrl+Enter)"
        };
        const COPY_URLS: &str = if cfg!(target_os = "macos") {
            "Copy URL(s) (Cmd+C)"
        } else {
            "Copy URL(s) (Ctrl+C)"
        };
        const OPEN_FOLDER: &str = if cfg!(target_os = "macos") {
            "Open download folder (Cmd+Shift+O)"
        } else {
            "Open download folder (Ctrl+Shift+O)"
        };
        const CLEAR_GRABBER: &str = if cfg!(target_os = "macos") {
            "Clear LinkGrabber (Cmd+Shift+Del)"
        } else {
            "Clear LinkGrabber (Ctrl+Shift+Del)"
        };
        const REMOVE_FINISHED: &str = if cfg!(target_os = "macos") {
            "Remove finished (Cmd+Shift+Del)"
        } else {
            "Remove finished (Ctrl+Shift+Del)"
        };
        match self.kind {
            Kind::Grabber => vec![
                ("Add to downloads (Enter)", RowAction::Confirm),
                (ADD_AND_START, RowAction::ConfirmAndStart),
                (COPY_URLS, RowAction::CopyUrls),
                ("Expand all", RowAction::ExpandAll),
                ("Collapse all", RowAction::CollapseAll),
                ("Remove (Del)", RowAction::RemoveStaged),
                (CLEAR_GRABBER, RowAction::ClearGrabber),
            ],
            Kind::Downloads => {
                let mut actions = vec![
                    (START_SELECTED, RowAction::Start),
                    ("Pause", RowAction::Pause),
                    (COPY_URLS, RowAction::CopyUrls),
                    ("Expand all", RowAction::ExpandAll),
                    ("Collapse all", RowAction::CollapseAll),
                ];
                if !self.remote {
                    actions.push((OPEN_FOLDER, RowAction::OpenFolder));
                }
                actions.push(("Remove (Del)", RowAction::Remove));
                actions.push((REMOVE_FINISHED, RowAction::RemoveFinished));
                actions
            }
        }
    }

    fn columns(&self) -> &'static [&'static str] {
        columns_of(self.kind)
    }

    fn text(&self, row: usize, col: usize) -> String {
        match self.kind {
            Kind::Downloads => self.tree.download_cell(row, col),
            Kind::Grabber => self.tree.grabber_cell(row, col),
        }
    }
}

impl TableDelegate for TreeTable {
    fn columns_count(&self, _: &App) -> usize {
        self.visible.len()
    }

    fn rows_count(&self, _: &App) -> usize {
        self.tree.rows.len()
    }

    fn column(&self, col_ix: usize, _: &App) -> Column {
        let col_ix = self.logical(col_ix);
        let name = self.columns()[col_ix];
        let width = match col_ix {
            0 => 320.,
            PROGRESS_COL if self.kind == Kind::Downloads => 180.,
            _ => 110.,
        };
        let sort = match self.tree.sort_spec() {
            Some(spec) if spec.col == col_ix => match spec.dir {
                SortDir::Asc => ColumnSort::Ascending,
                SortDir::Desc => ColumnSort::Descending,
            },
            _ => ColumnSort::Default,
        };
        Column::new(name, name).width(px(width)).sort(sort)
    }

    fn perform_sort(
        &mut self,
        col_ix: usize,
        sort: ColumnSort,
        _: &mut Window,
        cx: &mut Context<TableState<Self>>,
    ) {
        let col_ix = self.logical(col_ix);
        let spec = match sort {
            ColumnSort::Ascending => Some(SortSpec {
                col: col_ix,
                dir: SortDir::Asc,
            }),
            ColumnSort::Descending => Some(SortSpec {
                col: col_ix,
                dir: SortDir::Desc,
            }),
            ColumnSort::Default => None,
        };
        let lead = self.tree.set_sort(spec);
        let shell = self.shell.clone();
        let table = cx.weak_entity();
        cx.defer(move |cx| {
            table
                .update(cx, |table, cx| sync_table_lead(table, lead, cx))
                .ok();
            shell.update(cx, |_, cx| cx.notify()).ok();
        });
    }

    fn render_th(
        &mut self,
        col_ix: usize,
        _: &mut Window,
        cx: &mut Context<TableState<Self>>,
    ) -> impl IntoElement {
        let col_ix = self.logical(col_ix);
        let name = self.columns()[col_ix];
        let shell = self.shell.clone();
        let menu = column_menu(self.kind, cx.weak_entity(), self.shell.clone());
        div()
            .id(("th-sort", col_ix))
            .w_full()
            .cursor_pointer()
            .on_click(cx.listener(move |table, _, _, cx| {
                let next = next_sort(table.delegate().tree.sort_spec(), col_ix);
                let lead = table.delegate_mut().tree.set_sort(next);
                table.refresh(cx);
                sync_table_lead(table, lead, cx);
                shell.update(cx, |_, cx| cx.notify()).ok();
            }))
            .child(name)
            .context_menu(menu)
    }

    fn render_tr(
        &mut self,
        row_ix: usize,
        _: &mut Window,
        cx: &mut Context<TableState<Self>>,
    ) -> Stateful<Div> {
        let mut tr = div().id(("row", row_ix));
        if row_ix >= self.tree.rows.len() {
            return tr;
        }
        let is_selected = self.tree.is_row_selected(row_ix);
        let is_lead = self.tree.lead_row() == Some(row_ix);
        if is_selected {
            let bg = if cx.theme().list.active_highlight {
                cx.theme().tokens.table_active
            } else {
                cx.theme().tokens.accent
            };
            tr = tr.bg(bg);
        } else if is_lead {
            tr = tr.border_1().border_color(cx.theme().selection);
        }
        let shell = self.shell.clone();
        tr.on_click(cx.listener(move |table, e: &ClickEvent, window, cx| {
            let mods = e.modifiers();
            let toggle = if cfg!(target_os = "macos") {
                mods.platform
            } else {
                mods.control
            };
            if mods.shift {
                let lead = table.delegate_mut().tree.select_range_to(row_ix);
                table.focus_handle(cx).focus(window, cx);
                sync_table_lead(table, lead, cx);
                shell.update(cx, |_, cx| cx.notify()).ok();
            } else if toggle {
                table.delegate_mut().tree.toggle_row(row_ix);
                table.focus_handle(cx).focus(window, cx);
                sync_table_lead(table, Some(row_ix), cx);
                shell.update(cx, |_, cx| cx.notify()).ok();
            }
        }))
    }

    fn render_td(
        &mut self,
        row_ix: usize,
        col_ix: usize,
        _: &mut Window,
        cx: &mut Context<TableState<Self>>,
    ) -> impl IntoElement {
        let col_ix = self.logical(col_ix);
        let text = self.text(row_ix, col_ix);
        match (col_ix, self.tree.rows.get(row_ix)) {
            (0, Some(Row::Package(group))) => {
                let group = *group;
                let kind = self.kind;
                let shell = self.shell.clone();
                let chevron = if self.tree.is_expanded(group) {
                    "▾"
                } else {
                    "▸"
                };
                h_flex()
                    .gap_1()
                    .child(
                        Button::new(("toggle", group))
                            .ghost()
                            .xsmall()
                            .label(chevron)
                            .on_click(cx.listener(move |table, _, _, cx| {
                                cx.stop_propagation();
                                let selected = table.selected_row();
                                let lead = table.delegate_mut().tree.toggle(group, selected);
                                let expanded = table.delegate().tree.expanded_keys();
                                sync_table_lead(table, lead, cx);
                                shell
                                    .update(cx, |shell, cx| {
                                        shell.save_expanded_packages(kind, expanded, cx);
                                    })
                                    .ok();
                            })),
                    )
                    .child(text)
                    .into_any_element()
            }
            (0, Some(Row::Item(..))) => div().pl_6().child(text).into_any_element(),
            (1, Some(Row::Package(g))) => {
                let hosts = self.tree.groups[*g].unique_hosts();
                if hosts.is_empty() {
                    text.into_any_element()
                } else {
                    let mut row = h_flex().gap_1().items_center();
                    for host in hosts.iter().take(4) {
                        row = row.child(host_icon(host, &self.favicons));
                    }
                    if hosts.len() > 4 {
                        row = row.child(format!("+{}", hosts.len() - 4));
                    }
                    row.into_any_element()
                }
            }
            (1, Some(Row::Item(g, i))) => {
                let host = &self.tree.groups[*g].items[*i].host;
                h_flex()
                    .gap_1()
                    .items_center()
                    .child(host_icon(host, &self.favicons))
                    .child(host.clone())
                    .into_any_element()
            }
            (PROGRESS_COL, Some(_)) if self.kind == Kind::Downloads => {
                let value = self.tree.progress(row_ix).map_or(0., |p| p * 100.);
                h_flex()
                    .gap_2()
                    .w_full()
                    .child(
                        div()
                            .flex_1()
                            .child(Progress::new(("progress", row_ix)).value(value)),
                    )
                    .child(text)
                    .into_any_element()
            }
            (3, Some(row)) if self.kind == Kind::Grabber => render_availability_cell(
                &self.tree,
                row,
                cx.theme().green,
                cx.theme().red,
                cx.theme().muted_foreground,
            ),
            _ => text.into_any_element(),
        }
    }

    fn cell_label(&self, row_ix: usize, col_ix: usize, _: &App) -> Option<SharedString> {
        Some(self.text(row_ix, self.logical(col_ix)).into())
    }

    fn context_menu(
        &mut self,
        row_ix: usize,
        menu: PopupMenu,
        _: &mut Window,
        _: &mut Context<TableState<Self>>,
    ) -> PopupMenu {
        let target = if self.tree.is_row_selected(row_ix) && self.tree.selected_rows().len() > 1 {
            self.target_for_selection()
        } else {
            self.target(row_ix)
        };
        let Some(target) = target else {
            return menu;
        };
        self.actions()
            .into_iter()
            .fold(menu, |menu, (label, action)| {
                let (shell, target) = (self.shell.clone(), target.clone());
                menu.item(PopupMenuItem::new(label).on_click(move |_, window, cx| {
                    shell
                        .update(cx, |shell, cx| {
                            if action == RowAction::Remove {
                                Shell::confirm_remove(target.clone(), window, cx);
                            } else {
                                shell.row_action(action, target.clone(), cx);
                            }
                        })
                        .ok();
                }))
            })
    }
}

const fn columns_of(kind: Kind) -> &'static [&'static str] {
    match kind {
        Kind::Downloads => &DOWNLOAD_COLUMNS,
        Kind::Grabber => &GRABBER_COLUMNS,
    }
}

fn column_menu(
    kind: Kind,
    table: WeakEntity<TableState<TreeTable>>,
    shell: WeakEntity<Shell>,
) -> impl Fn(PopupMenu, &mut Window, &mut Context<PopupMenu>) -> PopupMenu + 'static {
    move |menu, _, cx| {
        let Some(hidden) = table
            .upgrade()
            .map(|t| t.read(cx).delegate().hidden.clone())
        else {
            return menu;
        };
        columns_of(kind).iter().fold(menu, |menu, &name| {
            let item = PopupMenuItem::new(name).checked(!hidden.iter().any(|h| h == name));
            if name == "Name" {
                return menu.item(item.disabled(true));
            }
            let (table, shell) = (table.clone(), shell.clone());
            menu.item(item.on_click(move |_, _, cx| {
                let Ok(hidden) = table.update(cx, |table, cx| {
                    let hidden = table.delegate_mut().toggle_column(name);
                    table.refresh(cx);
                    cx.notify();
                    hidden
                }) else {
                    return;
                };
                shell
                    .update(cx, |shell, cx| shell.save_hidden_columns(kind, hidden, cx))
                    .ok();
            }))
        })
    }
}

fn next_sort(current: Option<SortSpec>, col_ix: usize) -> Option<SortSpec> {
    match current {
        Some(spec) if spec.col == col_ix => match spec.dir {
            SortDir::Desc => Some(SortSpec {
                col: col_ix,
                dir: SortDir::Asc,
            }),
            SortDir::Asc => None,
        },
        _ => Some(SortSpec {
            col: col_ix,
            dir: SortDir::Desc,
        }),
    }
}

pub fn sync_table_lead(
    table: &mut TableState<TreeTable>,
    lead: Option<usize>,
    cx: &mut Context<TableState<TreeTable>>,
) {
    table.delegate_mut().own_select_events += 1;
    match lead {
        Some(ix) if table.delegate().tree.is_row_selected(ix) => {
            table.set_selected_row(ix, cx);
        }
        Some(ix) => {
            table.clear_selection(cx);
            table.scroll_to_row(ix, cx);
        }
        None => table.clear_selection(cx),
    }
    cx.notify();
}

#[derive(Debug, Clone, Copy)]
pub enum AccountAction {
    ToggleEnabled(bool),
    Recheck,
    Remove,
}

pub struct AccountTable {
    pub accounts: Vec<AccountView>,
    shell: WeakEntity<Shell>,
}

impl AccountTable {
    pub fn new(shell: WeakEntity<Shell>) -> Self {
        Self {
            accounts: Vec::new(),
            shell,
        }
    }

    #[must_use]
    pub fn account(&self, row: usize) -> Option<&AccountView> {
        self.accounts.get(row)
    }
}

impl TableDelegate for AccountTable {
    fn columns_count(&self, _: &App) -> usize {
        ACCOUNT_COLUMNS.len()
    }

    fn rows_count(&self, _: &App) -> usize {
        self.accounts.len()
    }

    fn column(&self, col_ix: usize, _: &App) -> Column {
        let name = ACCOUNT_COLUMNS[col_ix];
        let width = match col_ix {
            0 | 1 => 160.,
            7 => 220.,
            _ => 100.,
        };
        Column::new(name, name).width(px(width))
    }

    fn render_td(
        &mut self,
        row_ix: usize,
        col_ix: usize,
        _: &mut Window,
        _: &mut Context<TableState<Self>>,
    ) -> impl IntoElement {
        self.accounts
            .get(row_ix)
            .map_or_else(String::new, |a| account_cell(a, col_ix))
    }

    fn cell_label(&self, row_ix: usize, col_ix: usize, _: &App) -> Option<SharedString> {
        Some(
            self.accounts
                .get(row_ix)
                .map_or_else(String::new, |a| account_cell(a, col_ix))
                .into(),
        )
    }

    fn context_menu(
        &mut self,
        row_ix: usize,
        menu: PopupMenu,
        _: &mut Window,
        _: &mut Context<TableState<Self>>,
    ) -> PopupMenu {
        let Some(account) = self.accounts.get(row_ix) else {
            return menu;
        };
        let toggle_label = if account.enabled { "Disable" } else { "Enable" };
        [
            (toggle_label, AccountAction::ToggleEnabled(!account.enabled)),
            ("Recheck", AccountAction::Recheck),
            ("Remove", AccountAction::Remove),
        ]
        .into_iter()
        .fold(menu, |menu, (label, action)| {
            let (shell, id) = (self.shell.clone(), account.id.clone());
            menu.item(PopupMenuItem::new(label).on_click(move |_, _, cx| {
                shell
                    .update(cx, |shell, cx| shell.account_action(action, id.clone(), cx))
                    .ok();
            }))
        })
    }
}

fn render_availability_cell(
    tree: &Tree,
    row: &Row,
    online_color: Hsla,
    offline_color: Hsla,
    muted: Hsla,
) -> AnyElement {
    match *row {
        Row::Package(g) => {
            let (online, offline, total) = tree.groups[g].availability_counts();
            if total == 0 {
                return String::new().into_any_element();
            }
            let (icon, color) = if online == total {
                (IconName::Check, online_color)
            } else if offline == total {
                (IconName::CircleX, offline_color)
            } else {
                (IconName::CircleAlert, muted)
            };
            h_flex()
                .gap_1()
                .items_center()
                .child(Icon::new(icon).size_4().text_color(color))
                .child(format!("{online}/{total} online"))
                .into_any_element()
        }
        Row::Item(g, i) => match tree.groups[g].items[i].online {
            Availability::Online => Icon::new(IconName::Check)
                .size_4()
                .text_color(online_color)
                .into_any_element(),
            Availability::Offline { status: Some(code) } => h_flex()
                .gap_1()
                .items_center()
                .child(
                    Icon::new(IconName::CircleX)
                        .size_4()
                        .text_color(offline_color),
                )
                .child(code.to_string())
                .into_any_element(),
            Availability::Offline { status: None } => Icon::new(IconName::CircleX)
                .size_4()
                .text_color(offline_color)
                .into_any_element(),
            Availability::Unknown => Icon::new(IconName::CircleAlert)
                .size_4()
                .text_color(muted)
                .into_any_element(),
        },
    }
}
