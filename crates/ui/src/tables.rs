//! Table delegates over the [`Tree`] view-model: chevron toggle, progress bars, row menu.

use std::path::{Path, PathBuf};

use fetchdeck_core::storage::AccountView;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::menu::{PopupMenu, PopupMenuItem};
use gpui_kit::component::progress::Progress;
use gpui_kit::component::table::{Column, TableDelegate, TableState};
use gpui_kit::component::{Sizable, h_flex};
use gpui_kit::{
    App, Context, IntoElement, ParentElement, SharedString, Styled, WeakEntity, Window, div, px,
};

use crate::shell::Shell;
use crate::state::{
    ACCOUNT_COLUMNS, DOWNLOAD_COLUMNS, GRABBER_COLUMNS, PROGRESS_COL, Row, Tree, account_cell,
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
    /// Downloads: the package, or the one item.
    Remove,
    RemoveFinished,
    OpenFolder,
    CopyUrls,
    Confirm,
    ConfirmAndStart,
    RemoveStaged,
    ClearGrabber,
}

/// What a row action works on, captured when the menu opens so a refresh cannot shift it.
#[derive(Debug, Clone)]
pub struct Target {
    /// Package id (Downloads) or package name (`LinkGrabber`).
    pub package: String,
    pub ids: Vec<String>,
    pub urls: Vec<String>,
    /// Item row: the file; package row: its folder.
    pub path: Option<PathBuf>,
    pub item: bool,
}

pub struct TreeTable {
    pub tree: Tree,
    kind: Kind,
    remote: bool,
    shell: WeakEntity<Shell>,
}

impl TreeTable {
    pub fn new(kind: Kind, remote: bool, shell: WeakEntity<Shell>) -> Self {
        Self {
            tree: Tree::default(),
            kind,
            remote,
            shell,
        }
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
        Some(Target {
            package: group.key.clone(),
            ids: self.tree.ids_at(row),
            urls: self.tree.urls_at(row),
            path,
            item: item.is_some(),
        })
    }

    fn actions(&self) -> Vec<(&'static str, RowAction)> {
        match self.kind {
            Kind::Grabber => vec![
                ("Add to downloads", RowAction::Confirm),
                ("Add and start", RowAction::ConfirmAndStart),
                ("Copy URL(s)", RowAction::CopyUrls),
                ("Remove", RowAction::RemoveStaged),
                ("Clear LinkGrabber", RowAction::ClearGrabber),
            ],
            Kind::Downloads => {
                let mut actions = vec![
                    ("Start", RowAction::Start),
                    ("Pause", RowAction::Pause),
                    ("Copy URL(s)", RowAction::CopyUrls),
                ];
                // The folder lives on the server's disk when connected remotely.
                if !self.remote {
                    actions.push(("Open download folder", RowAction::OpenFolder));
                }
                actions.push(("Remove", RowAction::Remove));
                actions.push(("Remove finished", RowAction::RemoveFinished));
                actions
            }
        }
    }

    fn columns(&self) -> &'static [&'static str] {
        match self.kind {
            Kind::Downloads => &DOWNLOAD_COLUMNS,
            Kind::Grabber => &GRABBER_COLUMNS,
        }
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
        self.columns().len()
    }

    fn rows_count(&self, _: &App) -> usize {
        self.tree.rows.len()
    }

    fn column(&self, col_ix: usize, _: &App) -> Column {
        let name = self.columns()[col_ix];
        let width = match col_ix {
            0 => 320.,
            PROGRESS_COL if self.kind == Kind::Downloads => 180.,
            _ => 110.,
        };
        Column::new(name, name).width(px(width))
    }

    fn render_td(
        &mut self,
        row_ix: usize,
        col_ix: usize,
        _: &mut Window,
        cx: &mut Context<TableState<Self>>,
    ) -> impl IntoElement {
        let text = self.text(row_ix, col_ix);
        match (col_ix, self.tree.rows.get(row_ix)) {
            (0, Some(Row::Package(group))) => {
                let group = *group;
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
                                // The row's own click would select it; only collapse here.
                                cx.stop_propagation();
                                let selected = table.selected_row();
                                match table.delegate_mut().tree.toggle(group, selected) {
                                    Some(ix) if Some(ix) != selected => {
                                        table.set_selected_row(ix, cx);
                                    }
                                    Some(_) => {}
                                    None => table.clear_selection(cx),
                                }
                                cx.notify();
                            })),
                    )
                    .child(text)
                    .into_any_element()
            }
            (0, Some(Row::Item(..))) => div().pl_6().child(text).into_any_element(),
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
            _ => text.into_any_element(),
        }
    }

    fn cell_label(&self, row_ix: usize, col_ix: usize, _: &App) -> Option<SharedString> {
        Some(self.text(row_ix, col_ix).into())
    }

    fn context_menu(
        &mut self,
        row_ix: usize,
        menu: PopupMenu,
        _: &mut Window,
        _: &mut Context<TableState<Self>>,
    ) -> PopupMenu {
        let Some(target) = self.target(row_ix) else {
            return menu;
        };
        self.actions()
            .into_iter()
            .fold(menu, |menu, (label, action)| {
                let (shell, target) = (self.shell.clone(), target.clone());
                menu.item(PopupMenuItem::new(label).on_click(move |_, _, cx| {
                    shell
                        .update(cx, |shell, cx| shell.row_action(action, target.clone(), cx))
                        .ok();
                }))
            })
    }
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
