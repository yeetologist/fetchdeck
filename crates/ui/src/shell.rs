use std::collections::HashSet;
use std::convert::Infallible;
use std::fmt::Display;
use std::future::Future;
use std::path::PathBuf;
use std::sync::Arc;

use base64::Engine;
use fetchdeck_core::client::{CaptchaChallenge, CaptchaRequest, CoreClient, CoreError, CoreEvent};
use fetchdeck_core::linkgrabber::naming::FileType;
use fetchdeck_core::storage::{AppConfig, StagedLinkRecord};
use fetchdeck_core::updater::{PRODUCTION_RELEASES_URL, latest_release};
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::checkbox::Checkbox;
use gpui_kit::component::input::{Input, InputEvent, InputState, Textarea, TextareaState};
use gpui_kit::component::label::Label;
use gpui_kit::component::menu::{DropdownMenu, PopupMenuItem};
use gpui_kit::component::select::{SearchableVec, Select, SelectEvent, SelectState};
use gpui_kit::component::spinner::Spinner;
use gpui_kit::component::status_bar::StatusBar;
use gpui_kit::component::switch::Switch;
use gpui_kit::component::tab::TabBar;
use gpui_kit::component::table::{DataTable, TableEvent, TableState};
use gpui_kit::component::theme::{ActiveTheme, ThemeRegistry};
use gpui_kit::component::{Icon, IconName, Sizable, WindowExt, h_flex, v_flex};
use gpui_kit::{
    App, AppContext, ClipboardItem, Context, Entity, ExternalPaths, FocusHandle, Image,
    ImageFormat, InteractiveElement, IntoElement, ParentElement, PathPromptOptions, Render,
    StatefulInteractiveElement, Styled, Subscription, Window, div, img, px,
};
use tokio::runtime::Handle;
use tokio::sync::broadcast::error::RecvError;

use crate::favicons::{
    FaviconEntry, FaviconMap, fetch_favicon, host_icon, new_favicon_map, normalize_host,
};

use crate::state::{
    ACCOUNTS_TAB, AUTO_EXTRACT_CHOICES, COLLISION_POLICIES, GrabberViews, Group, LINKGRABBER_TAB,
    MoveTarget, PIXELDRAIN_OFFICIAL_FLAG, PropertiesForm, PropertiesTarget, Reorder, SPEED_PRESETS,
    SettingsForm, ShellState, Update, auto_extract_label, collision_label, crawler_label,
    custom_limit, download_groups, file_type_label, format_rate, grabber_groups, is_container,
    limit_label, next_image_captcha, pending_token_captchas, pixeldrain_notice_due, tab_labels,
    validate_add_account,
};
use crate::tables::{
    AccountAction, AccountTable, Kind, RowAction, Target, TreeTable, sync_table_lead,
};
use crate::theme::{
    DEFAULT_LIGHT_THEME, THEME_PREFERENCES, ThemePreference, UiPrefs, apply_theme,
    available_themes, register_builtin_themes, resolve_theme_name,
};

gpui_kit::actions!(
    fetchdeck,
    [
        RemoveSelected,
        ConfirmSelected,
        ConfirmAndStartSelected,
        CopySelectedUrls,
        PasteLinks,
        PasteLinksDeep,
        SelectAllRows,
        RenameSelected,
        OpenSelectedFolder,
        ClearOrRemoveFinished,
        OpenAddLinks,
        OpenContainer,
        StartAllDownloads,
        PauseAllDownloads,
        SwitchToDownloads,
        SwitchToLinkGrabber,
        SwitchToAccounts,
        SwitchToSettings,
        ToggleClipboardMonitor,
        ToggleViewsSidebar,
        TogglePropertiesPanel,
        CancelActiveCrawl,
        ShowShortcuts,
        ShiftSelectUp,
        ShiftSelectDown,
        ShiftSelectFirst,
        ShiftSelectLast,
        ShiftSelectPageUp,
        ShiftSelectPageDown,
        CursorUp,
        CursorDown,
        ToggleSelected,
        TreeCollapseOrParent,
        TreeExpand,
        MovePackagesUp,
        MovePackagesDown,
        MovePackagesTop,
        MovePackagesBottom,
        FocusSearch
    ]
);

const PAGE_STEP: usize = 10;
const SETTINGS_TAB: usize = 3;
const MOD_LABEL: &str = if cfg!(target_os = "macos") {
    "Cmd"
} else {
    "Ctrl"
};

type Table = Entity<TableState<TreeTable>>;
type AccountsTable = Entity<TableState<AccountTable>>;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Notice {
    Closed,
    Pending,
    Open,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum PixeldrainChoice {
    Proxy,
    Official,
    AddAccount,
}

pub struct Shell {
    focus_handle: FocusHandle,
    core: CoreClient,
    rt: Handle,
    state: ShellState,
    downloads: Table,
    grabber: Table,
    download_search: Entity<InputState>,
    grabber_search: Entity<InputState>,
    staged: Vec<StagedLinkRecord>,
    accounts: AccountsTable,
    account_hosters: Vec<String>,
    selected_hoster: Option<String>,
    account_user: Entity<InputState>,
    account_pass: Entity<InputState>,
    captcha_answer: Entity<InputState>,
    open_captcha_id: Option<String>,
    links: Entity<TextareaState>,
    dir: Entity<InputState>,
    various_limit: Entity<InputState>,
    max_concurrent: Entity<InputState>,
    max_chunks: Entity<InputState>,
    passwords: Entity<TextareaState>,
    hoster_rules: Entity<TextareaState>,
    proxies: Entity<TextareaState>,
    schedule: Entity<TextareaState>,
    dlc_url: Entity<InputState>,
    watch_folder: Entity<InputState>,
    api_bind: Entity<InputState>,
    prop_package: Entity<InputState>,
    prop_filename: Entity<InputState>,
    prop_folder: Entity<InputState>,
    prop_password: Entity<InputState>,
    prop_target: Option<PropertiesTarget>,
    prop_form: Option<PropertiesForm>,
    show_properties: bool,
    show_views: bool,
    favicons: FaviconMap,
    favicon_dir: Option<PathBuf>,
    favicon_http: reqwest::Client,
    _subscriptions: Vec<Subscription>,
    token_path: Option<PathBuf>,
    ui_prefs: UiPrefs,
    ui_prefs_path: PathBuf,
    form: SettingsForm,
    pixeldrain_dismiss: bool,
    pixeldrain_notice: Notice,
}

impl Shell {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        core: CoreClient,
        rt: Handle,
        config: &AppConfig,
        remote: bool,
        token_path: Option<PathBuf>,
        favicon_dir: Option<PathBuf>,
        ui_prefs: UiPrefs,
        ui_prefs_path: PathBuf,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let me = cx.weak_entity();
        let favicons = new_favicon_map();
        let initial_form = SettingsForm::from_config(config).with_remote(remote);
        let accounts = {
            let delegate = AccountTable::new(me.clone());
            cx.new(|cx| TableState::new(delegate, window, cx))
        };
        let account_pass = cx.new(|cx| {
            let mut input = InputState::new(window, cx);
            input.set_masked(true, window, cx);
            input
        });
        let downloads =
            make_tree_table(Kind::Downloads, config, remote, &favicons, &me, window, cx);
        let grabber = make_tree_table(Kind::Grabber, config, remote, &favicons, &me, window, cx);
        let prop_package = cx.new(|cx| InputState::new(window, cx));
        let prop_filename = cx.new(|cx| InputState::new(window, cx));
        let prop_folder = cx.new(|cx| InputState::new(window, cx));
        let prop_password = cx.new(|cx| InputState::new(window, cx));
        let mut subscriptions = Self::subscribe_controls(
            [&downloads, &grabber],
            [&prop_package, &prop_filename, &prop_folder, &prop_password],
            window,
            cx,
        );
        subscriptions.extend(Self::subscribe_theme_observers(window, cx));
        let download_search = search_input(window, cx);
        let grabber_search = search_input(window, cx);
        subscriptions.extend(Self::subscribe_search(
            [(&download_search, &downloads), (&grabber_search, &grabber)],
            window,
            cx,
        ));
        apply_theme(&ui_prefs, Some(window), cx);
        let mut shell = Self {
            focus_handle: cx.focus_handle(),
            downloads,
            grabber,
            download_search,
            grabber_search,
            staged: Vec::new(),
            accounts,
            account_hosters: Vec::new(),
            selected_hoster: None,
            account_user: cx.new(|cx| InputState::new(window, cx)),
            account_pass,
            captcha_answer: cx.new(|cx| InputState::new(window, cx)),
            open_captcha_id: None,
            links: cx.new(|cx| TextareaState::new(window, cx).rows(10)),
            dir: cx.new(|cx| InputState::new(window, cx)),
            various_limit: cx.new(|cx| InputState::new(window, cx)),
            max_concurrent: cx.new(|cx| InputState::new(window, cx)),
            max_chunks: cx.new(|cx| InputState::new(window, cx)),
            passwords: cx.new(|cx| TextareaState::new(window, cx).rows(4)),
            hoster_rules: cx.new(|cx| TextareaState::new(window, cx).rows(4)),
            proxies: cx.new(|cx| TextareaState::new(window, cx).rows(3)),
            schedule: cx.new(|cx| TextareaState::new(window, cx).rows(4)),
            dlc_url: cx.new(|cx| InputState::new(window, cx)),
            watch_folder: cx.new(|cx| InputState::new(window, cx)),
            api_bind: cx.new(|cx| InputState::new(window, cx)),
            prop_package,
            prop_filename,
            prop_folder,
            prop_password,
            prop_target: None,
            prop_form: None,
            show_properties: true,
            show_views: true,
            favicons,
            favicon_dir,
            favicon_http: reqwest::Client::new(),
            _subscriptions: subscriptions,
            token_path,
            ui_prefs,
            ui_prefs_path,
            form: initial_form.clone(),
            pixeldrain_dismiss: false,
            pixeldrain_notice: Notice::Closed,
            core,
            rt,
            state: ShellState {
                remote,
                ..ShellState::default()
            },
        };
        shell.focus_handle.focus(window, cx);
        shell.state.load(config);
        shell.fill_form(initial_form, window, cx);
        shell.listen(cx);
        shell.listen_clipboard(cx);
        shell.refresh(cx);
        shell.check_app_release(cx);
        shell
    }

    fn subscribe_search(
        pairs: [(&Entity<InputState>, &Table); 2],
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Vec<Subscription> {
        let mut subs = Vec::new();
        for (input, table) in pairs {
            let table = table.clone();
            subs.push(cx.subscribe_in(
                input,
                window,
                move |_, input, event: &InputEvent, _, cx| {
                    if matches!(event, InputEvent::Change) {
                        let query = input.read(cx).value().to_string();
                        table.update(cx, |table, cx| {
                            let lead = table.delegate_mut().tree.set_query(&query);
                            table.refresh(cx);
                            sync_table_lead(table, lead, cx);
                        });
                        cx.notify();
                    }
                },
            ));
        }
        subs
    }

    fn subscribe_theme_observers(window: &mut Window, cx: &mut Context<Self>) -> [Subscription; 2] {
        [
            cx.observe_window_appearance(window, |this, window, cx| {
                if this.ui_prefs.theme_mode == ThemePreference::System {
                    apply_theme(&this.ui_prefs, Some(window), cx);
                }
            }),
            cx.observe_global_in::<ThemeRegistry>(window, |this, window, cx| {
                register_builtin_themes(cx);
                apply_theme(&this.ui_prefs, Some(window), cx);
                cx.notify();
            }),
        ]
    }

    fn subscribe_controls(
        tables: [&Table; 2],
        inputs: [&Entity<InputState>; 4],
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Vec<Subscription> {
        let mut subs = Vec::new();
        for tbl in tables {
            subs.push(cx.subscribe_in(
                tbl,
                window,
                |this, table, event: &TableEvent, window, cx| match event {
                    TableEvent::SelectRow(ix) => {
                        table.update(cx, |table, _| {
                            if !table.delegate_mut().take_own_select_event() {
                                table.delegate_mut().tree.select_only(*ix);
                            }
                        });
                        this.sync_properties_if_needed(window, cx);
                        cx.notify();
                    }
                    TableEvent::ClearSelection => {
                        table.update(cx, |table, _| {
                            if !table.delegate_mut().take_own_select_event() {
                                table.delegate_mut().tree.clear_selection();
                            }
                        });
                        this.sync_properties_if_needed(window, cx);
                        cx.notify();
                    }
                    _ => {}
                },
            ));
        }
        for input in inputs {
            subs.push(
                cx.subscribe_in(input, window, |this, _, event: &InputEvent, window, cx| {
                    if matches!(event, InputEvent::PressEnter { .. }) {
                        this.save_properties(window, cx);
                    }
                }),
            );
        }
        subs
    }

    fn call<T, E>(
        &self,
        cx: &mut Context<Self>,
        fut: impl Future<Output = Result<T, E>> + Send + 'static,
        done: impl FnOnce(&mut Self, T, &mut Context<Self>) + 'static,
    ) where
        T: Send + 'static,
        E: Display + Send + 'static,
    {
        let task = self.rt.spawn(fut);
        cx.spawn(async move |this, cx| {
            let result = match task.await {
                Ok(Ok(value)) => Ok(value),
                Ok(Err(e)) => Err(e.to_string()),
                Err(e) => Err(e.to_string()),
            };
            this.update(cx, |this, cx| {
                match result {
                    Ok(value) => done(this, value, cx),
                    Err(e) => this.state.last_error = Some(e),
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn listen_clipboard(&self, cx: &mut Context<Self>) {
        let mut links = self.core.clipboard_links();
        cx.spawn(async move |this, cx| {
            loop {
                let text = match links.recv().await {
                    Ok(text) => text,
                    Err(RecvError::Lagged(_)) => continue,
                    Err(RecvError::Closed) => break,
                };
                let alive = this.update(cx, |this, cx| {
                    if this.pixeldrain_notice_wanted(&text, cx) {
                        this.pixeldrain_notice = Notice::Pending;
                        cx.notify();
                    }
                });
                if alive.is_err() {
                    break;
                }
            }
        })
        .detach();
    }

    fn listen(&self, cx: &mut Context<Self>) {
        let mut events = self.core.subscribe();
        cx.spawn(async move |this, cx| {
            loop {
                let alive = match events.recv().await {
                    Ok(CoreEvent::Resync) | Err(RecvError::Lagged(_)) => {
                        this.update(cx, |this, cx| this.refresh(cx))
                    }
                    Ok(event) => this.update(cx, |this, cx| this.on_event(&event, cx)),
                    Err(RecvError::Closed) => break,
                };
                if alive.is_err() {
                    break;
                }
            }
        })
        .detach();
    }

    fn on_event(&mut self, event: &CoreEvent, cx: &mut Context<Self>) {
        match self.state.apply(event) {
            Update::Redraw => cx.notify(),
            Update::Rows => {
                let mut changed = false;
                self.downloads.update(cx, |table, cx| {
                    if table.delegate_mut().tree.apply(event) {
                        changed = true;
                        cx.notify();
                    }
                });
                if (changed && self.ui_prefs.show_overview && self.state.tab == 0)
                    || matches!(event, CoreEvent::ItemState { error: Some(_), .. })
                {
                    cx.notify();
                }
            }
            Update::Refresh => self.refresh(cx),
        }
    }

    fn refresh(&self, cx: &mut Context<Self>) {
        let core = self.core.clone();
        self.call(
            cx,
            async move {
                let downloads = core.downloads().await?;
                let staged = core.link_grabber().await?;
                let accounts = core.accounts().await?;
                let hosters = core.account_hosters().await?;
                let captchas = core.captchas().await?;
                let crawler = core.crawler_status().await?;
                Ok::<_, CoreError>((
                    downloads,
                    staged,
                    accounts,
                    hosters,
                    captchas,
                    crawler,
                    core.config().await,
                ))
            },
            |this, (downloads, staged, accounts, hosters, captchas, crawler, config), cx| {
                this.state.load(&config);
                this.state.captchas = captchas;
                this.state.crawler = crawler;
                let hosts: Vec<String> = downloads
                    .iter()
                    .flat_map(|p| p.items.iter().map(|i| i.host.clone()))
                    .chain(staged.iter().map(|r| r.link.host.clone()))
                    .collect();
                this.ensure_favicons(hosts, cx);
                this.staged = staged;
                this.state.views.prune(&this.staged);
                load_table(&this.downloads, download_groups(&downloads), cx);
                this.reload_grabber(cx);
                let download_keys: HashSet<String> =
                    downloads.iter().map(|p| p.package.id.clone()).collect();
                this.prune_expanded_packages(Kind::Downloads, &download_keys, cx);
                let grabber_keys: HashSet<String> =
                    this.staged.iter().map(|r| r.package_name.clone()).collect();
                this.prune_expanded_packages(Kind::Grabber, &grabber_keys, cx);
                this.accounts.update(cx, |table, cx| {
                    let selected = table.selected_row();
                    table.delegate_mut().accounts = accounts;
                    let last = table.delegate().accounts.len().checked_sub(1);
                    match (selected, last) {
                        (Some(ix), Some(max)) if ix > max => table.set_selected_row(max, cx),
                        (Some(_), None) => table.clear_selection(cx),
                        _ => {}
                    }
                    cx.notify();
                });
                if !this
                    .selected_hoster
                    .as_ref()
                    .is_some_and(|h| hosters.contains(h))
                {
                    this.selected_hoster = hosters.first().cloned();
                }
                this.account_hosters = hosters;
            },
        );
    }

    fn ensure_favicons(&self, hosts: impl IntoIterator<Item = String>, cx: &mut Context<Self>) {
        let mut to_fetch = Vec::new();
        if let Ok(mut map) = self.favicons.write() {
            for raw in hosts {
                if let Some(norm) = normalize_host(&raw)
                    && !map.contains_key(&norm)
                {
                    map.insert(norm.clone(), FaviconEntry::Loading);
                    to_fetch.push(norm);
                }
            }
        }
        for host in to_fetch {
            let client = self.favicon_http.clone();
            let cache_dir = self.favicon_dir.clone();
            let map = Arc::clone(&self.favicons);
            let fetch_host = host.clone();
            let task = self.rt.spawn(async move {
                fetch_favicon(&client, cache_dir.as_deref(), &fetch_host).await
            });
            cx.spawn(async move |this, cx| {
                let image = task.await.ok().flatten();
                let entry = image.map_or(FaviconEntry::Missing, FaviconEntry::Loaded);
                if let Ok(mut guard) = map.write() {
                    guard.insert(host, entry);
                }
                this.update(cx, |this, cx| {
                    this.downloads.update(cx, |_, cx| cx.notify());
                    this.grabber.update(cx, |_, cx| cx.notify());
                    cx.notify();
                })
                .ok();
            })
            .detach();
        }
    }

    fn solve_captcha(&mut self, id: String, answer: Option<String>, cx: &mut Context<Self>) {
        self.state.captchas.retain(|c| c.id != id);
        if self.open_captcha_id.as_deref() == Some(id.as_str()) {
            self.open_captcha_id = None;
        }
        let core = self.core.clone();
        self.call(
            cx,
            async move { core.solve_captcha(&id, answer).await },
            |this, (), _| this.state.last_error = None,
        );
    }

    fn sync_captcha_dialog(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let next = next_image_captcha(&self.state.captchas).cloned();
        let next_id = next.as_ref().map(|req| req.id.clone());
        if self.open_captcha_id == next_id {
            return;
        }
        let had_open = self.open_captcha_id.is_some();
        self.open_captcha_id = next_id;
        let shell = cx.weak_entity();
        window.defer(cx, move |window, cx| {
            if had_open {
                window.close_dialog(cx);
            }
            if let Some(request) = next {
                shell
                    .update(cx, |this, cx| {
                        this.open_captcha_dialog(request, window, cx);
                    })
                    .ok();
            }
        });
    }

    fn open_captcha_dialog(
        &self,
        request: CaptchaRequest,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let CaptchaChallenge::Image {
            mime,
            data_base64,
            hint,
        } = request.challenge
        else {
            return;
        };
        let decoded = decode_captcha_image(&mime, &data_base64);
        self.captcha_answer
            .update(cx, |input, cx| input.set_value(String::new(), window, cx));
        let (answer_input, shell) = (self.captcha_answer.clone(), cx.weak_entity());
        let id = request.id;
        let plugin = request.plugin;
        window.open_dialog(cx, move |dialog, _, _| {
            let mut body = v_flex().gap_3();
            if let Some(image) = decoded.clone() {
                body = body.child(img(image).max_w(px(360.)).max_h(px(160.)));
            }
            if let Some(hint_text) = hint.clone() {
                body = body.child(Label::new(hint_text));
            }
            body = body.child(
                v_flex()
                    .gap_1()
                    .child(Label::new("Answer"))
                    .child(Input::new(&answer_input)),
            );
            let (skip_shell, skip_id) = (shell.clone(), id.clone());
            let (submit_shell, submit_id, submit_input) =
                (shell.clone(), id.clone(), answer_input.clone());
            dialog
                .title(format!("CAPTCHA ({plugin})"))
                .w(px(420.))
                .close_button(false)
                .overlay_closable(false)
                .keyboard(false)
                .child(body)
                .footer(
                    h_flex()
                        .gap_2()
                        .justify_end()
                        .child(Button::new("skip-captcha").label("Skip").on_click(
                            move |_, window, cx| {
                                window.close_dialog(cx);
                                skip_shell
                                    .update(cx, |this, cx| {
                                        this.solve_captcha(skip_id.clone(), None, cx);
                                    })
                                    .ok();
                            },
                        ))
                        .child(
                            Button::new("submit-captcha")
                                .primary()
                                .label("Submit")
                                .on_click(move |_, window, cx| {
                                    let answer = submit_input.read(cx).value().to_string();
                                    window.close_dialog(cx);
                                    submit_shell
                                        .update(cx, |this, cx| {
                                            this.solve_captcha(submit_id.clone(), Some(answer), cx);
                                        })
                                        .ok();
                                }),
                        ),
                )
        });
    }

    pub fn account_action(&self, action: AccountAction, id: String, cx: &mut Context<Self>) {
        let core = self.core.clone();
        self.call(
            cx,
            async move {
                match action {
                    AccountAction::ToggleEnabled(enabled) => {
                        core.set_account_enabled(&id, enabled).await
                    }
                    AccountAction::Recheck => core.recheck_account(&id).await.map(|_| ()),
                    AccountAction::Remove => core.remove_account(&id).await,
                }
            },
            |_, (), _| {},
        );
    }

    fn selected_account_action(
        &mut self,
        build: impl FnOnce(&fetchdeck_core::storage::AccountView) -> AccountAction,
        cx: &mut Context<Self>,
    ) {
        let table = self.accounts.read(cx);
        let picked = table
            .selected_row()
            .and_then(|row| table.delegate().account(row))
            .map(|acct| (acct.id.clone(), build(acct)));
        let Some((id, action)) = picked else {
            self.state.last_error = Some("Select an account first".to_owned());
            cx.notify();
            return;
        };
        self.account_action(action, id, cx);
    }

    fn submit_add_account(
        &mut self,
        username: &str,
        password: &str,
        cx: &mut Context<Self>,
    ) -> bool {
        match validate_add_account(self.selected_hoster.as_deref(), username, password) {
            Ok((hoster, user, pass)) => {
                let (h, u, p) = (hoster.to_owned(), user.to_owned(), pass.to_owned());
                let core = self.core.clone();
                self.call(
                    cx,
                    async move { core.add_account(&h, &u, &p).await },
                    |this, _, _| this.state.last_error = None,
                );
                true
            }
            Err(err) => {
                self.state.last_error = Some(err);
                cx.notify();
                false
            }
        }
    }

    fn open_add_account(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.selected_hoster.is_none() {
            self.selected_hoster = self.account_hosters.first().cloned();
        }
        self.account_user
            .update(cx, |input, cx| input.set_value(String::new(), window, cx));
        self.account_pass.update(cx, |input, cx| {
            input.set_value(String::new(), window, cx);
            input.set_masked(true, window, cx);
        });
        let hoster_select = cx.new(|cx| {
            SelectState::new(
                SearchableVec::new(self.account_hosters.clone()),
                None,
                window,
                cx,
            )
            .searchable(true)
        });
        if let Some(current) = self.selected_hoster.clone() {
            hoster_select.update(cx, |select, cx| {
                select.set_selected_value(&current, window, cx);
            });
        }
        cx.subscribe(
            &hoster_select,
            |this, _, event: &SelectEvent<SearchableVec<String>>, cx| {
                let SelectEvent::Confirm(value) = event;
                this.selected_hoster.clone_from(value);
                cx.notify();
            },
        )
        .detach();
        let (user, pass, shell) = (
            self.account_user.clone(),
            self.account_pass.clone(),
            cx.weak_entity(),
        );
        window.open_dialog(cx, move |dialog, _, _| {
            let hoster_btn = Select::new(&hoster_select)
                .placeholder("Choose a hoster")
                .search_placeholder("Search hosters");
            let (u, p, submit_shell) = (user.clone(), pass.clone(), shell.clone());
            dialog
                .title("Add Account")
                .w(px(460.))
                .child(
                    v_flex()
                        .gap_3()
                        .child(
                            v_flex()
                                .gap_1()
                                .child(Label::new("Hoster"))
                                .child(hoster_btn),
                        )
                        .child(
                            v_flex()
                                .gap_1()
                                .child(Label::new("Username"))
                                .child(Input::new(&user)),
                        )
                        .child(
                            v_flex()
                                .gap_1()
                                .child(Label::new("Password"))
                                .child(Input::new(&pass).mask_toggle()),
                        ),
                )
                .footer(
                    h_flex().gap_2().justify_end().child(
                        Button::new("submit-account")
                            .primary()
                            .label("Add")
                            .on_click(move |_, window, cx| {
                                let username = u.read(cx).value().to_string();
                                let password = p.read(cx).value().to_string();
                                p.update(cx, |input, cx| {
                                    input.set_value(String::new(), window, cx);
                                });
                                let close = submit_shell
                                    .update(cx, |this, cx| {
                                        this.submit_add_account(&username, &password, cx)
                                    })
                                    .unwrap_or(true);
                                if close {
                                    window.close_dialog(cx);
                                }
                            }),
                    ),
                )
        });
    }

    pub fn row_action(&mut self, action: RowAction, target: Target, cx: &mut Context<Self>) {
        let Target {
            packages,
            remove_packages,
            remove_items,
            ids,
            urls,
            path,
            item,
        } = target;
        match (action, path) {
            (RowAction::CopyUrls, _) => {
                cx.write_to_clipboard(ClipboardItem::new_string(urls.join("\n")));
                return;
            }
            (RowAction::OpenFolder, Some(path)) if item => return cx.reveal_path(&path),
            (RowAction::OpenFolder, Some(path)) => return cx.open_with_system(&path),
            (RowAction::OpenFolder, None) => return,
            (RowAction::ExpandAll, _) => {
                self.set_all_expanded(true, cx);
                return;
            }
            (RowAction::CollapseAll, _) => {
                self.set_all_expanded(false, cx);
                return;
            }
            (RowAction::Confirm, _) => {
                self.confirm_grabber_links(ids, false, cx);
                return;
            }
            (RowAction::ConfirmAndStart, _) => {
                self.confirm_grabber_links(ids, true, cx);
                return;
            }
            _ => {}
        }
        let core = self.core.clone();
        self.call(
            cx,
            async move {
                match action {
                    RowAction::Start => {
                        for id in &packages {
                            core.start(id).await?;
                        }
                        Ok(())
                    }
                    RowAction::Pause => {
                        for id in &packages {
                            core.pause(id).await?;
                        }
                        Ok(())
                    }
                    RowAction::Remove | RowAction::RemoveWithFiles => {
                        let files = action == RowAction::RemoveWithFiles;
                        for id in &remove_packages {
                            core.remove(id, files).await?;
                        }
                        if !remove_items.is_empty() {
                            core.remove_items(&remove_items, files).await?;
                        }
                        Ok(())
                    }
                    RowAction::RemoveFinished => core.remove_finished().await,
                    RowAction::RemoveStaged => core.remove_staged(&ids).await,
                    RowAction::ClearGrabber => {
                        let all: Vec<String> = core
                            .link_grabber()
                            .await?
                            .into_iter()
                            .map(|r| r.id)
                            .collect();
                        core.remove_staged(&all).await
                    }
                    RowAction::CopyUrls
                    | RowAction::OpenFolder
                    | RowAction::ExpandAll
                    | RowAction::CollapseAll
                    | RowAction::Confirm
                    | RowAction::ConfirmAndStart => Ok(()),
                }
            },
            |_, (), _| {},
        );
    }

    fn active_tree_table(&self) -> Option<Table> {
        self.active_tree_kind().map(|(_, table)| table)
    }

    fn active_tree_kind(&self) -> Option<(Kind, Table)> {
        match self.state.tab {
            0 => Some((Kind::Downloads, self.downloads.clone())),
            LINKGRABBER_TAB => Some((Kind::Grabber, self.grabber.clone())),
            _ => None,
        }
    }

    fn set_all_expanded(&self, expand: bool, cx: &mut Context<Self>) {
        let Some((kind, table)) = self.active_tree_kind() else {
            return;
        };
        let changed = table.update(cx, |table, cx| {
            let before = table.delegate().tree.expanded_keys();
            let lead = if expand {
                table.delegate_mut().tree.expand_all()
            } else {
                table.delegate_mut().tree.collapse_all()
            };
            sync_table_lead(table, lead, cx);
            let after = table.delegate().tree.expanded_keys();
            (before != after).then_some(after)
        });
        if let Some(expanded) = changed {
            self.save_expanded_packages(kind, expanded, cx);
        }
    }

    fn update_active_tree_expansion(
        &mut self,
        window: &mut Window,
        cx: &mut Context<Self>,
        op: impl FnOnce(&mut crate::state::Tree) -> Option<usize>,
    ) {
        let Some((kind, table)) = self.active_tree_kind() else {
            return;
        };
        let changed = table.update(cx, |table, cx| {
            let before = table.delegate().tree.expanded_keys();
            let lead = op(&mut table.delegate_mut().tree);
            sync_table_lead(table, lead, cx);
            let after = table.delegate().tree.expanded_keys();
            (before != after).then_some(after)
        });
        if let Some(expanded) = changed {
            self.save_expanded_packages(kind, expanded, cx);
        }
        self.sync_properties_if_needed(window, cx);
        cx.notify();
    }

    fn selected_target(&self, cx: &Context<Self>) -> Option<(bool, Target)> {
        let table = self.active_tree_table()?;
        let target = table.read(cx).delegate().target_for_selection()?;
        Some((self.state.tab == LINKGRABBER_TAB, target))
    }

    fn update_active_tree(
        &mut self,
        window: &mut Window,
        cx: &mut Context<Self>,
        op: impl FnOnce(&mut crate::state::Tree) -> Option<usize>,
    ) {
        let Some(table) = self.active_tree_table() else {
            return;
        };
        table.update(cx, |table, cx| {
            let lead = op(&mut table.delegate_mut().tree);
            sync_table_lead(table, lead, cx);
        });
        self.sync_properties_if_needed(window, cx);
        cx.notify();
    }

    fn reorder_packages(&mut self, dir: Reorder, cx: &mut Context<Self>) {
        let Some(table) = self.active_tree_table() else {
            return;
        };
        let grabber = self.state.tab == LINKGRABBER_TAB;
        let next = table.update(cx, |table, cx| {
            let tree = &table.delegate().tree;
            let order = match tree.reordered_item_ids(dir) {
                Some(ids) if ids.is_empty() => return None,
                Some(ids) => (ids, true),
                None => (tree.reordered_package_keys(dir)?, false),
            };
            if table.delegate().tree.sort_spec().is_some() {
                let lead = table.delegate_mut().tree.clear_sort();
                table.refresh(cx);
                sync_table_lead(table, lead, cx);
            }
            Some(order)
        });
        if let Some(order) = next {
            let core = self.core.clone();
            self.call(
                cx,
                async move {
                    match order {
                        (ids, true) => core.reorder_items(&ids, grabber).await,
                        (keys, false) if grabber => core.reorder_staged_packages(&keys).await,
                        (keys, false) => core.reorder_packages(&keys).await,
                    }
                },
                |_, (), _| {},
            );
        }
    }

    fn on_select_all(&mut self, _: &SelectAllRows, window: &mut Window, cx: &mut Context<Self>) {
        self.update_active_tree(window, cx, crate::state::Tree::select_all);
    }

    fn on_shift_up(&mut self, _: &ShiftSelectUp, window: &mut Window, cx: &mut Context<Self>) {
        self.update_active_tree(window, cx, |t| t.step_range(MoveTarget::Up));
    }

    fn on_shift_down(&mut self, _: &ShiftSelectDown, window: &mut Window, cx: &mut Context<Self>) {
        self.update_active_tree(window, cx, |t| t.step_range(MoveTarget::Down));
    }

    fn on_shift_first(
        &mut self,
        _: &ShiftSelectFirst,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.update_active_tree(window, cx, |t| t.step_range(MoveTarget::Home));
    }

    fn on_shift_last(&mut self, _: &ShiftSelectLast, window: &mut Window, cx: &mut Context<Self>) {
        self.update_active_tree(window, cx, |t| t.step_range(MoveTarget::End));
    }

    fn on_shift_page_up(
        &mut self,
        _: &ShiftSelectPageUp,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.update_active_tree(window, cx, |t| t.step_range(MoveTarget::PageUp(PAGE_STEP)));
    }

    fn on_shift_page_down(
        &mut self,
        _: &ShiftSelectPageDown,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.update_active_tree(window, cx, |t| {
            t.step_range(MoveTarget::PageDown(PAGE_STEP))
        });
    }

    fn on_cursor_up(&mut self, _: &CursorUp, window: &mut Window, cx: &mut Context<Self>) {
        self.update_active_tree(window, cx, |t| t.move_lead(-1));
    }

    fn on_cursor_down(&mut self, _: &CursorDown, window: &mut Window, cx: &mut Context<Self>) {
        self.update_active_tree(window, cx, |t| t.move_lead(1));
    }

    fn on_toggle_selected(
        &mut self,
        _: &ToggleSelected,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.update_active_tree(window, cx, |t| t.toggle_lead().map(|(ix, _)| ix));
    }

    fn on_tree_collapse(
        &mut self,
        _: &TreeCollapseOrParent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.update_active_tree_expansion(window, cx, crate::state::Tree::collapse_or_parent);
    }

    fn on_tree_expand(&mut self, _: &TreeExpand, window: &mut Window, cx: &mut Context<Self>) {
        self.update_active_tree_expansion(window, cx, crate::state::Tree::expand_selected);
    }

    fn on_move_up(&mut self, _: &MovePackagesUp, _: &mut Window, cx: &mut Context<Self>) {
        self.reorder_packages(Reorder::Up, cx);
    }

    fn on_move_down(&mut self, _: &MovePackagesDown, _: &mut Window, cx: &mut Context<Self>) {
        self.reorder_packages(Reorder::Down, cx);
    }

    fn on_move_top(&mut self, _: &MovePackagesTop, _: &mut Window, cx: &mut Context<Self>) {
        self.reorder_packages(Reorder::Top, cx);
    }

    fn on_move_bottom(&mut self, _: &MovePackagesBottom, _: &mut Window, cx: &mut Context<Self>) {
        self.reorder_packages(Reorder::Bottom, cx);
    }

    fn on_remove_key(&mut self, _: &RemoveSelected, window: &mut Window, cx: &mut Context<Self>) {
        match self.selected_target(cx) {
            Some((true, target)) => self.row_action(RowAction::RemoveStaged, target, cx),
            Some((false, target)) => Self::confirm_remove(target, window, cx),
            None => {}
        }
    }

    pub fn confirm_remove(target: Target, window: &mut Window, cx: &mut Context<Self>) {
        let shell = cx.weak_entity();
        window.open_dialog(cx, move |dialog, _, _| {
            let run = |action: RowAction| {
                let (shell, target) = (shell.clone(), target.clone());
                move |window: &mut Window, cx: &mut App| {
                    window.close_dialog(cx);
                    shell
                        .update(cx, |shell, cx| shell.row_action(action, target, cx))
                        .ok();
                }
            };
            let (enter, list, files) = (
                run(RowAction::Remove),
                run(RowAction::Remove),
                run(RowAction::RemoveWithFiles),
            );
            dialog
                .title("Remove downloads")
                .w(px(480.))
                .child(Label::new(
                    "Remove the selected downloads from the list only, or also delete their files from disk? Deleted files are gone for good.",
                ))
                .on_ok(move |_, window, cx| {
                    enter.clone()(window, cx);
                    false
                })
                .footer(
                    h_flex()
                        .gap_2()
                        .justify_end()
                        .child(
                            Button::new("remove-cancel")
                                .label("Cancel")
                                .on_click(|_, window, cx| window.close_dialog(cx)),
                        )
                        .child(
                            Button::new("remove-with-files")
                                .danger()
                                .label("Remove and delete files")
                                .on_click(move |_, window, cx| files.clone()(window, cx)),
                        )
                        .child(
                            Button::new("remove-from-list")
                                .primary()
                                .label("Remove from list")
                                .on_click(move |_, window, cx| list.clone()(window, cx)),
                        ),
                )
        });
    }

    fn on_confirm_key(&mut self, _: &ConfirmSelected, _: &mut Window, cx: &mut Context<Self>) {
        if self.state.tab == LINKGRABBER_TAB {
            self.confirm_selected(cx);
        }
    }

    fn on_copy_key(&mut self, _: &CopySelectedUrls, _: &mut Window, cx: &mut Context<Self>) {
        if let Some((_, target)) = self.selected_target(cx) {
            self.row_action(RowAction::CopyUrls, target, cx);
        }
    }

    fn on_paste_key(&mut self, _: &PasteLinks, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(text) = cx.read_from_clipboard().and_then(|item| item.text()) {
            self.add_links(text, window, cx);
        }
    }

    fn on_paste_deep_key(
        &mut self,
        _: &PasteLinksDeep,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if let Some(text) = cx.read_from_clipboard().and_then(|item| item.text()) {
            self.add_links_deep(text, window, cx);
        }
    }

    fn on_open_add_links(&mut self, _: &OpenAddLinks, window: &mut Window, cx: &mut Context<Self>) {
        self.open_add_links(window, cx);
    }

    fn start_all_downloads(&self, cx: &mut Context<Self>) {
        let core = self.core.clone();
        self.call(cx, async move { core.start_all().await }, |_, (), _| {});
    }

    fn pause_all_downloads(&self, cx: &mut Context<Self>) {
        let core = self.core.clone();
        self.call(
            cx,
            async move {
                core.pause_all().await;
                Ok::<_, CoreError>(())
            },
            |_, (), _| {},
        );
    }

    fn on_start_all(&mut self, _: &StartAllDownloads, _: &mut Window, cx: &mut Context<Self>) {
        self.start_all_downloads(cx);
    }

    fn on_pause_all(&mut self, _: &PauseAllDownloads, _: &mut Window, cx: &mut Context<Self>) {
        self.pause_all_downloads(cx);
    }

    fn on_confirm_and_start_key(
        &mut self,
        _: &ConfirmAndStartSelected,
        _: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if let Some((grabber, target)) = self.selected_target(cx) {
            let action = if grabber {
                RowAction::ConfirmAndStart
            } else {
                RowAction::Start
            };
            self.row_action(action, target, cx);
        }
    }

    fn on_open_folder_key(
        &mut self,
        _: &OpenSelectedFolder,
        _: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if !self.state.remote
            && let Some((false, target)) = self.selected_target(cx)
        {
            self.row_action(RowAction::OpenFolder, target, cx);
        }
    }

    fn on_clear_or_remove_finished_key(
        &mut self,
        _: &ClearOrRemoveFinished,
        _: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let action = match self.state.tab {
            0 => RowAction::RemoveFinished,
            LINKGRABBER_TAB => RowAction::ClearGrabber,
            _ => return,
        };
        let empty = Target {
            packages: Vec::new(),
            remove_packages: Vec::new(),
            remove_items: Vec::new(),
            ids: Vec::new(),
            urls: Vec::new(),
            path: None,
            item: false,
        };
        self.row_action(action, empty, cx);
    }

    fn on_rename_key(&mut self, _: &RenameSelected, window: &mut Window, cx: &mut Context<Self>) {
        if !matches!(self.state.tab, 0 | LINKGRABBER_TAB) {
            return;
        }
        self.show_properties = true;
        self.sync_properties_if_needed(window, cx);
        let input = match self.prop_target {
            Some(PropertiesTarget::DownloadItem { .. } | PropertiesTarget::GrabberLink { .. }) => {
                self.prop_filename.clone()
            }
            Some(
                PropertiesTarget::DownloadPackage { .. } | PropertiesTarget::GrabberPackage { .. },
            ) => self.prop_package.clone(),
            None => return,
        };
        window.defer(cx, move |window, cx| {
            input.update(cx, |state, cx| state.focus(window, cx));
        });
        cx.notify();
    }

    fn switch_tab(&mut self, tab: usize, cx: &mut Context<Self>) {
        self.state.tab = tab;
        cx.notify();
    }

    fn on_switch_downloads(
        &mut self,
        _: &SwitchToDownloads,
        _: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.switch_tab(0, cx);
    }

    fn on_switch_grabber(
        &mut self,
        _: &SwitchToLinkGrabber,
        _: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.switch_tab(LINKGRABBER_TAB, cx);
    }

    fn on_switch_accounts(&mut self, _: &SwitchToAccounts, _: &mut Window, cx: &mut Context<Self>) {
        self.switch_tab(ACCOUNTS_TAB, cx);
    }

    fn on_switch_settings(&mut self, _: &SwitchToSettings, _: &mut Window, cx: &mut Context<Self>) {
        self.switch_tab(SETTINGS_TAB, cx);
    }

    fn on_toggle_clipboard_monitor(
        &mut self,
        _: &ToggleClipboardMonitor,
        _: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.set_clipboard_monitor(!self.state.clipboard_monitor, cx);
    }

    fn on_toggle_views(&mut self, _: &ToggleViewsSidebar, _: &mut Window, cx: &mut Context<Self>) {
        self.show_views = !self.show_views;
        cx.notify();
    }

    fn on_toggle_properties(
        &mut self,
        _: &TogglePropertiesPanel,
        _: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.show_properties = !self.show_properties;
        cx.notify();
    }

    fn on_cancel_crawl(&mut self, _: &CancelActiveCrawl, _: &mut Window, cx: &mut Context<Self>) {
        if crawler_label(&self.state.crawler).is_some() {
            self.cancel_crawl(cx);
        }
    }

    fn open_shortcuts_dialog(window: &mut Window, cx: &mut Context<Self>) {
        let m = MOD_LABEL;
        let groups: Vec<(&'static str, Vec<(String, &'static str)>)> = vec![
            (
                "Link Grabbing",
                vec![
                    (format!("{m}+V"), "Paste links from clipboard"),
                    (format!("{m}+Shift+V"), "Deep-analyze links from clipboard"),
                    (format!("{m}+L"), "Open Add Links dialog"),
                    (format!("{m}+O"), "Open container (.dlc / .ccf / .rsdf)"),
                    ("Esc".to_owned(), "Cancel active LinkGrabber crawl"),
                ],
            ),
            (
                "Downloads & Rows",
                vec![
                    (format!("{m}+S / {m}+P"), "Start all / Pause all downloads"),
                    ("Enter".to_owned(), "Confirm selected (LinkGrabber)"),
                    (
                        format!("{m}+Enter"),
                        "Confirm & start (LinkGrabber) / Start selected",
                    ),
                    ("F2".to_owned(), "Rename selected in Properties panel"),
                    (format!("{m}+C"), "Copy selected URL(s)"),
                    (format!("{m}+Shift+O"), "Open download folder"),
                    ("Del".to_owned(), "Remove selected"),
                    (
                        format!("{m}+Shift+Del"),
                        "Remove finished / Clear LinkGrabber",
                    ),
                    ("Alt+Up / Down / Home / End".to_owned(), "Reorder packages"),
                ],
            ),
            (
                "Navigation & Panels",
                vec![
                    (format!("{m}+1..4 / {m}+,"), "Switch tabs / Open Settings"),
                    (format!("{m}+M"), "Toggle Clipboard monitor"),
                    (format!("{m}+B"), "Toggle LinkGrabber Views sidebar"),
                    ("Alt+Enter".to_owned(), "Toggle Properties panel"),
                    (format!("F1 / {m}+?"), "Show Keyboard Shortcuts"),
                    (
                        format!("{m}+F / Esc"),
                        "Search Downloads or LinkGrabber / clear",
                    ),
                ],
            ),
        ];
        window.open_dialog(cx, move |dialog, _, cx| {
            let muted = cx.theme().muted_foreground;
            let mut body = v_flex().gap_3();
            for (heading, rows) in &groups {
                let mut section = v_flex().gap_1().child(Label::new(*heading));
                for (keys, desc) in rows {
                    section = section.child(
                        h_flex()
                            .justify_between()
                            .gap_4()
                            .child(div().text_color(muted).child(Label::new(*desc)))
                            .child(Label::new(keys.clone())),
                    );
                }
                body = body.child(section);
            }
            dialog
                .title("Keyboard Shortcuts")
                .w(px(520.))
                .child(body)
                .footer(
                    h_flex().justify_end().child(
                        Button::new("close-shortcuts")
                            .primary()
                            .label("Close")
                            .on_click(|_, window, cx| window.close_dialog(cx)),
                    ),
                )
        });
    }

    fn open_add_links(&self, window: &mut Window, cx: &mut Context<Self>) {
        let text = cx
            .read_from_clipboard()
            .and_then(|item| item.text())
            .unwrap_or_default();
        self.links
            .update(cx, |input, cx| input.set_value(text, window, cx));
        let (links, shell) = (self.links.clone(), cx.weak_entity());
        window.open_dialog(cx, move |dialog, _, _| {
            let (links_deep, links_add, open, deep, add) = (
                links.clone(),
                links.clone(),
                shell.clone(),
                shell.clone(),
                shell.clone(),
            );
            dialog
                .title("Add Links")
                .w(px(600.))
                .child(Textarea::new(&links))
                .footer(
                    h_flex()
                        .gap_2()
                        .justify_end()
                        .child(
                            Button::new("open-container")
                                .label("Open container…")
                                .on_click(move |_, window, cx| {
                                    window.close_dialog(cx);
                                    open.update(cx, |_, cx| Self::pick_containers(cx)).ok();
                                }),
                        )
                        .child(Button::new("deep-analyze").label("Deep Analyze").on_click(
                            move |_, window, cx| {
                                let text = links_deep.read(cx).value().to_string();
                                window.close_dialog(cx);
                                deep.update(cx, |this, cx| this.add_links_deep(text, window, cx))
                                    .ok();
                            },
                        ))
                        .child(Button::new("add").primary().label("Add").on_click(
                            move |_, window, cx| {
                                let text = links_add.read(cx).value().to_string();
                                window.close_dialog(cx);
                                add.update(cx, |this, cx| this.add_links(text, window, cx))
                                    .ok();
                            },
                        )),
                )
        });
    }

    fn add_links(&mut self, text: String, window: &mut Window, cx: &mut Context<Self>) {
        self.add_links_with_options(text, false, window, cx);
    }

    fn add_links_deep(&mut self, text: String, window: &mut Window, cx: &mut Context<Self>) {
        self.add_links_with_options(text, true, window, cx);
    }

    fn add_links_with_options(
        &mut self,
        text: String,
        deep: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if self.pixeldrain_notice_wanted(&text, cx) {
            self.open_pixeldrain_notice(window, cx);
        }
        self.state.tab = LINKGRABBER_TAB;
        cx.notify();
        let core = self.core.clone();
        self.call(
            cx,
            async move { core.add_links_with_options(&text, deep).await },
            |this, report, _| {
                let mut notes = report.warnings;
                if report.duplicates_skipped > 0 {
                    notes.push(format!(
                        "{} link(s) skipped: already in Downloads or LinkGrabber",
                        report.duplicates_skipped
                    ));
                }
                if !notes.is_empty() {
                    this.state.last_error = Some(notes.join("; "));
                }
            },
        );
    }

    fn pixeldrain_notice_wanted(&self, text: &str, cx: &Context<Self>) -> bool {
        self.pixeldrain_notice != Notice::Open
            && pixeldrain_notice_due(
                text,
                &self.form,
                &self.accounts.read(cx).delegate().accounts,
            )
    }

    fn open_pixeldrain_notice(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.pixeldrain_dismiss = false;
        self.pixeldrain_notice = Notice::Open;
        let shell = cx.weak_entity();
        window.open_dialog(cx, move |dialog, _, cx| {
            let dismiss = shell
                .read_with(cx, |this, _| this.pixeldrain_dismiss)
                .unwrap_or_default();
            let button = |id: &'static str, label: &'static str, choice: PixeldrainChoice| {
                let shell = shell.clone();
                Button::new(id).label(label).on_click(move |_, window, cx| {
                    window.close_dialog(cx);
                    shell
                        .update(cx, |this, cx| this.pixeldrain_choice(choice, window, cx))
                        .ok();
                })
            };
            let toggle = shell.clone();
            dialog
                .title("Pixeldrain downloads")
                .close_button(false)
                .overlay_closable(false)
                .keyboard(false)
                .w(px(520.))
                .child(
                    v_flex()
                        .gap_3()
                        .child(Label::new(
                            "Pixeldrain links without an account download through the \
                             third-party proxy pixeldrain.eu.cc, which bypasses the 6 GB \
                             limit. Use the official servers or add a pixeldrain account \
                             instead if you prefer.",
                        ))
                        .child(
                            Checkbox::new("pixeldrain-dismiss")
                                .label("Don't show again")
                                .checked(dismiss)
                                .on_click(move |checked: &bool, _, cx| {
                                    let checked = *checked;
                                    toggle
                                        .update(cx, |this, cx| {
                                            this.pixeldrain_dismiss = checked;
                                            cx.notify();
                                        })
                                        .ok();
                                }),
                        ),
                )
                .footer(
                    h_flex()
                        .gap_2()
                        .justify_end()
                        .child(button(
                            "pixeldrain-account",
                            "Add account",
                            PixeldrainChoice::AddAccount,
                        ))
                        .child(button(
                            "pixeldrain-official",
                            "Use official (6 GB limit)",
                            PixeldrainChoice::Official,
                        ))
                        .child(
                            button("pixeldrain-proxy", "Keep proxy", PixeldrainChoice::Proxy)
                                .primary(),
                        ),
                )
        });
    }

    fn pixeldrain_choice(
        &mut self,
        choice: PixeldrainChoice,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.pixeldrain_notice = Notice::Closed;
        let official = choice == PixeldrainChoice::Official;
        let seen = self.pixeldrain_dismiss;
        if official || seen {
            self.form.pixeldrain_proxy &= !official;
            self.form.pixeldrain_notice_seen |= seen;
            let core = self.core.clone();
            self.call(
                cx,
                async move {
                    let mut config = core.config().await;
                    if official
                        && !config
                            .plugin_flags
                            .iter()
                            .any(|f| f == PIXELDRAIN_OFFICIAL_FLAG)
                    {
                        config
                            .plugin_flags
                            .push(PIXELDRAIN_OFFICIAL_FLAG.to_owned());
                    }
                    config.pixeldrain_notice_seen |= seen;
                    core.update_config(config).await
                },
                |_, (), _| {},
            );
        }
        if choice == PixeldrainChoice::AddAccount {
            if self.account_hosters.iter().any(|h| h == "pixeldrain") {
                self.selected_hoster = Some("pixeldrain".to_owned());
            }
            self.state.tab = ACCOUNTS_TAB;
            self.open_add_account(window, cx);
        }
    }

    fn cancel_crawl(&self, cx: &mut Context<Self>) {
        let core = self.core.clone();
        self.call(cx, async move { core.cancel_crawl().await }, |_, (), _| {});
    }

    fn pick_containers(cx: &mut Context<Self>) {
        let picked = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: true,
            prompt: Some("Open container".into()),
        });
        cx.spawn(async move |this, cx| {
            let paths = picked.await;
            this.update(cx, |this, cx| match paths {
                Ok(Ok(Some(paths))) => this.add_containers(paths, cx),
                Ok(Err(e)) => {
                    this.state.last_error = Some(e.to_string());
                    cx.notify();
                }
                _ => {}
            })
            .ok();
        })
        .detach();
    }

    fn add_containers(&mut self, paths: Vec<PathBuf>, cx: &mut Context<Self>) {
        let (containers, others): (Vec<_>, Vec<_>) =
            paths.into_iter().partition(|p| is_container(p));
        if !others.is_empty() {
            let names: Vec<_> = others.iter().map(|p| p.display().to_string()).collect();
            self.state.last_error = Some(format!(
                "Not a .dlc/.ccf/.rsdf container: {}",
                names.join(", ")
            ));
            cx.notify();
        }
        if containers.is_empty() {
            return;
        }
        self.state.tab = LINKGRABBER_TAB;
        cx.notify();
        let core = self.core.clone();
        self.call(
            cx,
            async move {
                for path in &containers {
                    core.add_container(path).await?;
                }
                Ok::<_, CoreError>(())
            },
            |_, (), _| {},
        );
    }

    fn reload_grabber(&self, cx: &mut Context<Self>) {
        let visible = self.state.views.visible_links(&self.staged);
        load_table(&self.grabber, grabber_groups(&visible), cx);
    }

    fn selected_properties(
        &self,
        cx: &Context<Self>,
    ) -> Option<(PropertiesTarget, PropertiesForm)> {
        match self.state.tab {
            0 => {
                let table = self.downloads.read(cx);
                let row = table
                    .delegate()
                    .tree
                    .lead_row()
                    .or_else(|| table.selected_row())?;
                table.delegate().tree.download_target(row)
            }
            LINKGRABBER_TAB => {
                let table = self.grabber.read(cx);
                let row = table
                    .delegate()
                    .tree
                    .lead_row()
                    .or_else(|| table.selected_row())?;
                table.delegate().tree.grabber_target(row)
            }
            _ => None,
        }
    }

    fn fill_prop_inputs(&self, form: &PropertiesForm, window: &mut Window, cx: &mut Context<Self>) {
        for (input, value) in [
            (&self.prop_package, &form.package_name),
            (&self.prop_filename, &form.filename),
            (&self.prop_folder, &form.download_folder),
            (&self.prop_password, &form.archive_password),
        ] {
            input.update(cx, |input, cx| input.set_value(value.clone(), window, cx));
        }
    }

    fn sync_properties_if_needed(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let current = self.selected_properties(cx);
        let next_target = current.as_ref().map(|(t, _)| t.clone());
        if self.prop_target == next_target {
            return;
        }
        self.prop_target = next_target;
        let next_form = current.map(|(_, f)| f);
        self.prop_form.clone_from(&next_form);
        if let Some(form) = next_form {
            let shell = cx.weak_entity();
            window.defer(cx, move |window, cx| {
                shell
                    .update(cx, |this, cx| {
                        this.fill_prop_inputs(&form, window, cx);
                        cx.notify();
                    })
                    .ok();
            });
        }
    }

    fn save_properties(&mut self, _: &mut Window, cx: &mut Context<Self>) {
        let (Some(target), Some(base)) = (self.prop_target.clone(), self.prop_form.clone()) else {
            return;
        };
        let form = PropertiesForm {
            package_name: self.prop_package.read(cx).value().to_string(),
            filename: self.prop_filename.read(cx).value().to_string(),
            download_folder: self.prop_folder.read(cx).value().to_string(),
            archive_password: self.prop_password.read(cx).value().to_string(),
            ..base
        };
        let update = match form.to_update() {
            Ok(update) => update,
            Err(err) => {
                self.state.last_error = Some(err);
                cx.notify();
                return;
            }
        };
        let saved = update.clone();
        let target_after = target.clone();
        let core = self.core.clone();
        self.call(
            cx,
            async move {
                match target {
                    PropertiesTarget::DownloadPackage { package_id } => {
                        core.update_download_properties(&package_id, None, update)
                            .await
                    }
                    PropertiesTarget::DownloadItem {
                        package_id,
                        item_id,
                    } => {
                        core.update_download_properties(&package_id, Some(&item_id), update)
                            .await
                    }
                    PropertiesTarget::GrabberPackage { package_name } => {
                        core.update_staged_properties(&package_name, None, update)
                            .await
                    }
                    PropertiesTarget::GrabberLink {
                        package_name,
                        link_id,
                    } => {
                        core.update_staged_properties(&package_name, Some(&link_id), update)
                            .await
                    }
                }
            },
            move |this, (), cx| {
                this.state.last_error = None;
                this.rename_expanded_grabber_package(&target_after, &saved.package_name, cx);
                if let Some(ref mut current) = this.prop_form {
                    current.package_name.clone_from(&saved.package_name);
                    current.download_folder.clone_from(&saved.download_folder);
                    if let Some(ref fname) = saved.filename {
                        current.filename.clone_from(fname);
                        current.title = format!("File Properties: {fname}");
                    } else {
                        current.title = format!("Package Properties: {}", saved.package_name);
                    }
                    current.original_passwords.clone_from(&saved.passwords);
                    current.archive_password = saved.passwords.first().cloned().unwrap_or_default();
                    current.auto_extract = saved.auto_extract;
                }
                this.prop_target = Some(match target_after {
                    PropertiesTarget::GrabberPackage { .. } => PropertiesTarget::GrabberPackage {
                        package_name: saved.package_name,
                    },
                    PropertiesTarget::GrabberLink { link_id, .. } => {
                        PropertiesTarget::GrabberLink {
                            package_name: saved.package_name,
                            link_id,
                        }
                    }
                    other => other,
                });
            },
        );
    }

    fn browse_prop_folder(window: &mut Window, cx: &mut Context<Self>) {
        let picked = cx.prompt_for_paths(PathPromptOptions {
            files: false,
            directories: true,
            multiple: false,
            prompt: Some("Save to folder".into()),
        });
        cx.spawn_in(window, async move |this, cx| {
            if let Ok(Ok(Some(paths))) = picked.await
                && let Some(dir) = paths.into_iter().next()
            {
                this.update_in(cx, |this, window, cx| {
                    let dir = dir.display().to_string();
                    this.prop_folder
                        .update(cx, |input, cx| input.set_value(dir, window, cx));
                })
                .ok();
            }
        })
        .detach();
    }

    fn confirm_grabber_links(&self, ids: Vec<String>, start: bool, cx: &mut Context<Self>) {
        if ids.is_empty() {
            return;
        }
        let core = self.core.clone();
        self.call(
            cx,
            async move {
                let created = core.confirm_links(&ids).await?;
                if start {
                    for id in &created {
                        core.start(id).await?;
                    }
                }
                let expanded = if created.is_empty() {
                    Vec::new()
                } else {
                    let config = core.config().await;
                    created
                        .into_iter()
                        .filter(|id| config.expanded_download_packages.contains(id))
                        .collect()
                };
                Ok::<_, CoreError>(expanded)
            },
            |this, expanded, cx| {
                if !expanded.is_empty() {
                    this.downloads.update(cx, |table, cx| {
                        if table.delegate_mut().tree.expand_keys(expanded) {
                            let lead = table.delegate().tree.lead_row();
                            sync_table_lead(table, lead, cx);
                        }
                    });
                }
            },
        );
    }

    fn confirm_selected(&mut self, cx: &mut Context<Self>) {
        let grabber = self.grabber.read(cx);
        let tree = &grabber.delegate().tree;
        let mut ids = tree.selected_ids();
        if ids.is_empty()
            && let Some(row) = tree.lead_row().or_else(|| grabber.selected_row())
        {
            ids = tree.ids_at(row);
        }
        if ids.is_empty() {
            self.state.last_error = Some("Select a LinkGrabber row first".to_owned());
            cx.notify();
            return;
        }
        self.confirm_grabber_links(ids, false, cx);
    }

    fn confirm_visible(&self, cx: &mut Context<Self>) {
        let ids = self.grabber.read(cx).delegate().tree.all_item_ids();
        self.confirm_grabber_links(ids, false, cx);
    }

    fn fill_form(&mut self, form: SettingsForm, window: &mut Window, cx: &mut Context<Self>) {
        for (input, value) in [
            (&self.dir, &form.download_dir),
            (&self.various_limit, &form.various_package_limit),
            (&self.max_concurrent, &form.max_concurrent),
            (&self.max_chunks, &form.max_chunks),
            (&self.dlc_url, &form.dlc_key_service_url),
            (&self.watch_folder, &form.folder_watch_dir),
            (&self.api_bind, &form.api_bind),
        ] {
            input.update(cx, |input, cx| input.set_value(value.clone(), window, cx));
        }
        self.passwords.update(cx, |input, cx| {
            input.set_value(form.passwords.clone(), window, cx);
        });
        self.hoster_rules.update(cx, |input, cx| {
            input.set_value(form.hoster_rules.clone(), window, cx);
        });
        self.schedule.update(cx, |input, cx| {
            input.set_value(form.schedule.clone(), window, cx);
        });
        self.proxies.update(cx, |input, cx| {
            input.set_value(form.proxies.clone(), window, cx);
        });
        self.form = form;
    }

    fn read_form(&self, cx: &Context<Self>) -> SettingsForm {
        let mut form = self.form.clone();
        form.download_dir = self.dir.read(cx).value().to_string();
        form.various_package_limit = self.various_limit.read(cx).value().to_string();
        form.max_concurrent = self.max_concurrent.read(cx).value().to_string();
        form.max_chunks = self.max_chunks.read(cx).value().to_string();
        form.passwords = self.passwords.read(cx).value().to_string();
        form.hoster_rules = self.hoster_rules.read(cx).value().to_string();
        form.schedule = self.schedule.read(cx).value().to_string();
        form.proxies = self.proxies.read(cx).value().to_string();
        form.dlc_key_service_url = self.dlc_url.read(cx).value().to_string();
        form.folder_watch_dir = self.watch_folder.read(cx).value().to_string();
        form.api_bind = self.api_bind.read(cx).value().to_string();
        form
    }

    fn save_settings(&self, window: &mut Window, cx: &mut Context<Self>) {
        let (form, core) = (self.read_form(cx), self.core.clone());
        let task = self.rt.spawn(async move {
            let merged = form.merge(core.config().await)?;
            core.update_config(merged.clone())
                .await
                .map_err(|e| e.to_string())?;
            Ok::<_, String>(merged)
        });
        cx.spawn_in(window, async move |this, cx| {
            let result = task.await.map_err(|e| e.to_string()).and_then(|r| r);
            this.update_in(cx, |this, window, cx| {
                match result {
                    Ok(config) => {
                        this.state.last_error = None;
                        this.state.load(&config);
                        let form =
                            SettingsForm::from_config(&config).with_remote(this.state.remote);
                        this.fill_form(form, window, cx);
                    }
                    Err(e) => this.state.last_error = Some(e),
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn browse_folder(window: &mut Window, cx: &mut Context<Self>) {
        let picked = cx.prompt_for_paths(PathPromptOptions {
            files: false,
            directories: true,
            multiple: false,
            prompt: Some("Download folder".into()),
        });
        cx.spawn_in(window, async move |this, cx| {
            if let Ok(Ok(Some(paths))) = picked.await
                && let Some(dir) = paths.into_iter().next()
            {
                this.update_in(cx, |this, window, cx| {
                    let dir = dir.display().to_string();
                    this.dir
                        .update(cx, |input, cx| input.set_value(dir, window, cx));
                })
                .ok();
            }
        })
        .detach();
    }

    fn set_speed_limit(&self, limit: Option<u64>, cx: &mut Context<Self>) {
        let core = self.core.clone();
        self.call(
            cx,
            async move { core.set_speed_limit(limit).await },
            move |this, (), _| this.state.speed_limit = limit,
        );
    }

    fn set_plugin_auto_update(&self, enabled: bool, cx: &mut Context<Self>) {
        let core = self.core.clone();
        self.call(
            cx,
            async move {
                let mut config = core.config().await;
                config.plugin_auto_update = enabled;
                core.update_config(config).await
            },
            move |this, (), _| this.state.plugin_auto_update = enabled,
        );
    }

    pub fn save_hidden_columns(&self, kind: Kind, hidden: Vec<String>, cx: &mut Context<Self>) {
        let core = self.core.clone();
        self.call(
            cx,
            async move {
                let mut config = core.config().await;
                match kind {
                    Kind::Downloads => config.hidden_download_columns = hidden,
                    Kind::Grabber => config.hidden_grabber_columns = hidden,
                }
                core.update_config(config).await
            },
            |_, (), _| {},
        );
    }

    pub fn save_expanded_packages(
        &self,
        kind: Kind,
        expanded: Vec<String>,
        cx: &mut Context<Self>,
    ) {
        let core = self.core.clone();
        self.call(
            cx,
            async move {
                let mut config = core.config().await;
                match kind {
                    Kind::Downloads => config.expanded_download_packages = expanded,
                    Kind::Grabber => config.expanded_grabber_packages = expanded,
                }
                core.update_config(config).await
            },
            |_, (), _| {},
        );
    }

    fn prune_expanded_packages(
        &self,
        kind: Kind,
        valid_keys: &HashSet<String>,
        cx: &mut Context<Self>,
    ) {
        let table = match kind {
            Kind::Downloads => &self.downloads,
            Kind::Grabber => &self.grabber,
        };
        let pruned = table.update(cx, |table, _| {
            if table.delegate_mut().tree.prune_expanded(valid_keys) {
                Some(table.delegate().tree.expanded_keys())
            } else {
                None
            }
        });
        if let Some(expanded) = pruned {
            self.save_expanded_packages(kind, expanded, cx);
        }
    }

    fn rename_expanded_grabber_package(
        &self,
        target: &PropertiesTarget,
        new_name: &str,
        cx: &mut Context<Self>,
    ) {
        let old_name = match target {
            PropertiesTarget::GrabberPackage { package_name }
            | PropertiesTarget::GrabberLink { package_name, .. }
                if package_name != new_name =>
            {
                package_name.as_str()
            }
            _ => return,
        };
        let renamed = self.grabber.update(cx, |table, _| {
            if table
                .delegate_mut()
                .tree
                .rename_expanded_key(old_name, new_name.to_owned())
            {
                Some(table.delegate().tree.expanded_keys())
            } else {
                None
            }
        });
        if let Some(expanded) = renamed {
            self.save_expanded_packages(Kind::Grabber, expanded, cx);
        }
    }

    fn check_plugin_updates(&self, cx: &mut Context<Self>) {
        let core = self.core.clone();
        self.call(
            cx,
            async move { core.update_plugins().await },
            |this, report, _| {
                this.state.last_error = Some(format!("Plugins: {}", report.summary()));
            },
        );
    }

    fn check_app_release(&self, cx: &mut Context<Self>) {
        self.call(
            cx,
            async move {
                let found = match url::Url::parse(PRODUCTION_RELEASES_URL) {
                    Ok(url) => latest_release(&reqwest::Client::new(), &url).await,
                    Err(err) => Err(err.into()),
                };
                Ok::<_, Infallible>(found.unwrap_or_else(|err| {
                    tracing::debug!(%err, "app release check failed");
                    None
                }))
            },
            |this, release, _| {
                if let Some(release) = release {
                    this.state.last_error =
                        Some(format!("FetchDeck {} is available", release.version));
                    this.state.release = Some(release);
                }
            },
        );
    }

    fn set_clipboard_monitor(&self, enabled: bool, cx: &mut Context<Self>) {
        let core = self.core.clone();
        self.call(
            cx,
            async move { core.set_clipboard_monitor(enabled).await },
            move |this, (), _| this.state.clipboard_monitor = enabled,
        );
    }

    fn save_ui_prefs(&self) {
        if let Err(err) = self.ui_prefs.save(&self.ui_prefs_path) {
            tracing::warn!(
                path = %self.ui_prefs_path.display(),
                %err,
                "failed to save ui.json"
            );
        }
    }

    fn persist_ui_prefs(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        apply_theme(&self.ui_prefs, Some(window), cx);
        self.save_ui_prefs();
        cx.notify();
    }

    fn set_show_overview(&mut self, show: bool, cx: &mut Context<Self>) {
        self.ui_prefs.show_overview = show;
        self.save_ui_prefs();
        cx.notify();
    }

    fn set_theme_mode(
        &mut self,
        mode: ThemePreference,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.ui_prefs.theme_mode = mode;
        self.persist_ui_prefs(window, cx);
    }

    fn set_dark_theme(&mut self, name: String, window: &mut Window, cx: &mut Context<Self>) {
        self.ui_prefs.dark_theme = name;
        self.persist_ui_prefs(window, cx);
    }

    fn set_light_theme(&mut self, name: String, window: &mut Window, cx: &mut Context<Self>) {
        self.ui_prefs.light_theme = name;
        self.persist_ui_prefs(window, cx);
    }

    fn theme_summary(&self, cx: &App) -> String {
        match self.ui_prefs.theme_mode {
            ThemePreference::System => "System".to_owned(),
            ThemePreference::Dark => resolve_theme_name(cx, &self.ui_prefs.dark_theme, true).into(),
            ThemePreference::Light => {
                let name = resolve_theme_name(cx, &self.ui_prefs.light_theme, false);
                if name.as_ref() == DEFAULT_LIGHT_THEME {
                    "Light".to_owned()
                } else {
                    name.into()
                }
            }
        }
    }

    fn theme_menu_button(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let entity = cx.entity();
        let current_mode = self.ui_prefs.theme_mode;
        let active_dark = resolve_theme_name(cx, &self.ui_prefs.dark_theme, true);
        let active_light = resolve_theme_name(cx, &self.ui_prefs.light_theme, false);
        let dark_themes = available_themes(cx, true);
        let light_themes = available_themes(cx, false);
        Button::new("theme-menu")
            .label(format!("Theme: {}", self.theme_summary(cx)))
            .dropdown_menu(move |mut menu, _, _| {
                menu = menu.label("Mode");
                for mode in THEME_PREFERENCES {
                    let entity = entity.clone();
                    menu = menu.item(
                        PopupMenuItem::new(mode.label())
                            .checked(mode == current_mode)
                            .on_click(move |_, window, cx| {
                                entity.update(cx, |this, cx| this.set_theme_mode(mode, window, cx));
                            }),
                    );
                }
                menu = menu.separator().label("Dark theme");
                for name in &dark_themes {
                    let entity = entity.clone();
                    let picked = name.to_string();
                    menu = menu.item(
                        PopupMenuItem::new(name.clone())
                            .checked(*name == active_dark)
                            .on_click(move |_, window, cx| {
                                let picked = picked.clone();
                                entity
                                    .update(cx, |this, cx| this.set_dark_theme(picked, window, cx));
                            }),
                    );
                }
                if light_themes.len() > 1 {
                    menu = menu.separator().label("Light theme");
                    for name in &light_themes {
                        let entity = entity.clone();
                        let picked = name.to_string();
                        menu = menu.item(
                            PopupMenuItem::new(name.clone())
                                .checked(*name == active_light)
                                .on_click(move |_, window, cx| {
                                    let picked = picked.clone();
                                    entity.update(cx, |this, cx| {
                                        this.set_light_theme(picked, window, cx);
                                    });
                                }),
                        );
                    }
                }
                menu
            })
    }

    fn appearance_section(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let entity = cx.entity();
        let current_mode = self.ui_prefs.theme_mode;
        let mode_picker = Button::new("settings-theme-mode")
            .label(format!("Mode: {}", current_mode.label()))
            .dropdown_menu(move |mut menu, _, _| {
                for mode in THEME_PREFERENCES {
                    let entity = entity.clone();
                    menu = menu.item(
                        PopupMenuItem::new(mode.label())
                            .checked(mode == current_mode)
                            .on_click(move |_, window, cx| {
                                entity.update(cx, |this, cx| this.set_theme_mode(mode, window, cx));
                            }),
                    );
                }
                menu
            });
        let entity = cx.entity();
        let active_dark = resolve_theme_name(cx, &self.ui_prefs.dark_theme, true);
        let dark_themes = available_themes(cx, true);
        let dark_picker = Button::new("settings-dark-theme")
            .label(format!("Dark theme: {active_dark}"))
            .dropdown_menu(move |mut menu, _, _| {
                for name in &dark_themes {
                    let entity = entity.clone();
                    let picked = name.to_string();
                    menu = menu.item(
                        PopupMenuItem::new(name.clone())
                            .checked(*name == active_dark)
                            .on_click(move |_, window, cx| {
                                let picked = picked.clone();
                                entity
                                    .update(cx, |this, cx| this.set_dark_theme(picked, window, cx));
                            }),
                    );
                }
                menu
            });
        let mut row = h_flex().gap_2().child(mode_picker).child(dark_picker);
        let light_themes = available_themes(cx, false);
        if light_themes.len() > 1 {
            let entity = cx.entity();
            let active_light = resolve_theme_name(cx, &self.ui_prefs.light_theme, false);
            let light_picker = Button::new("settings-light-theme")
                .label(format!("Light theme: {active_light}"))
                .dropdown_menu(move |mut menu, _, _| {
                    for name in &light_themes {
                        let entity = entity.clone();
                        let picked = name.to_string();
                        menu = menu.item(
                            PopupMenuItem::new(name.clone())
                                .checked(*name == active_light)
                                .on_click(move |_, window, cx| {
                                    let picked = picked.clone();
                                    entity.update(cx, |this, cx| {
                                        this.set_light_theme(picked, window, cx);
                                    });
                                }),
                        );
                    }
                    menu
                });
            row = row.child(light_picker);
        }
        v_flex()
            .gap_1()
            .child(Label::new(
                "Appearance (applies immediately; custom JSON themes load from themes/)",
            ))
            .child(row)
    }

    fn toolbar(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let entity = cx.entity();
        let current = self.state.speed_limit;
        let speed = Button::new("speed-limit")
            .label(format!("Speed: {}", limit_label(current)))
            .dropdown_menu(move |mut menu, _, _| {
                if let Some(label) = custom_limit(current) {
                    menu = menu.item(PopupMenuItem::new(label).checked(true).disabled(true));
                }
                for preset in SPEED_PRESETS {
                    let entity = entity.clone();
                    menu = menu.item(
                        PopupMenuItem::new(limit_label(preset))
                            .checked(preset == current)
                            .on_click(move |_, _, cx| {
                                entity.update(cx, |this, cx| this.set_speed_limit(preset, cx));
                            }),
                    );
                }
                menu
            });
        h_flex()
            .gap_2()
            .p_2()
            .child(
                Button::new("start")
                    .primary()
                    .label("Start")
                    .tooltip(format!("Start all downloads ({MOD_LABEL}+S)"))
                    .on_click(cx.listener(|this, _, _, cx| this.start_all_downloads(cx))),
            )
            .child(
                Button::new("pause")
                    .label("Pause")
                    .tooltip(format!("Pause all downloads ({MOD_LABEL}+P)"))
                    .on_click(cx.listener(|this, _, _, cx| this.pause_all_downloads(cx))),
            )
            .child(
                Button::new("add-links")
                    .label("Add Links")
                    .tooltip(format!("Add Links ({MOD_LABEL}+L)"))
                    .on_click(cx.listener(|this, _, window, cx| this.open_add_links(window, cx))),
            )
            .child(speed)
            .child(div().flex_1())
            .child(
                Button::new("shortcuts")
                    .label("?")
                    .tooltip(format!("Keyboard Shortcuts (F1 / {MOD_LABEL}+?)"))
                    .on_click(cx.listener(|_, _, window, cx| {
                        Self::open_shortcuts_dialog(window, cx);
                    })),
            )
            .child(self.theme_menu_button(cx))
    }

    fn accounts_view(&self, cx: &mut Context<Self>) -> impl IntoElement {
        v_flex()
            .size_full()
            .gap_2()
            .child(
                h_flex()
                    .gap_2()
                    .child(
                        Button::new("add-account")
                            .primary()
                            .label("Add account")
                            .on_click(cx.listener(|this, _, window, cx| {
                                this.open_add_account(window, cx);
                            })),
                    )
                    .child(
                        Button::new("toggle-account")
                            .label("Enable / Disable")
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.selected_account_action(
                                    |a| AccountAction::ToggleEnabled(!a.enabled),
                                    cx,
                                );
                            })),
                    )
                    .child(
                        Button::new("recheck-account")
                            .label("Recheck")
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.selected_account_action(|_| AccountAction::Recheck, cx);
                            })),
                    )
                    .child(
                        Button::new("remove-account")
                            .label("Remove")
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.selected_account_action(|_| AccountAction::Remove, cx);
                            })),
                    ),
            )
            .child(div().flex_1().child(DataTable::new(&self.accounts)))
    }

    fn auto_extract_menu(current: Option<bool>, cx: &mut Context<Self>) -> impl IntoElement {
        let entity = cx.entity();
        Button::new("prop-auto-extract")
            .small()
            .label(auto_extract_label(current))
            .dropdown_menu(move |mut menu, _, _| {
                for choice in AUTO_EXTRACT_CHOICES {
                    let entity = entity.clone();
                    menu = menu.item(
                        PopupMenuItem::new(auto_extract_label(choice))
                            .checked(choice == current)
                            .on_click(move |_, _, cx| {
                                entity.update(cx, |this, cx| {
                                    if let Some(ref mut f) = this.prop_form {
                                        f.auto_extract = choice;
                                    }
                                    cx.notify();
                                });
                            }),
                    );
                }
                menu
            })
    }

    fn properties_panel(
        &self,
        for_downloads: bool,
        cx: &mut Context<Self>,
    ) -> Option<impl IntoElement> {
        if !self.show_properties {
            return None;
        }
        let (Some(target), Some(form)) = (&self.prop_target, &self.prop_form) else {
            return None;
        };
        if target.is_downloads() != for_downloads {
            return None;
        }
        let row = |label: &'static str, content: gpui_kit::AnyElement| {
            h_flex()
                .gap_2()
                .items_center()
                .child(div().w(px(130.)).child(Label::new(label).id(label)))
                .child(div().flex_1().min_w_0().child(content))
        };
        let mut folder_row = h_flex().gap_2().items_center().child(
            div()
                .flex_1()
                .min_w_0()
                .child(Input::new(&self.prop_folder)),
        );
        if !self.state.remote {
            folder_row = folder_row.child(
                Button::new("prop-browse")
                    .small()
                    .label("Browse…")
                    .on_click(cx.listener(|_, _, window, cx| Self::browse_prop_folder(window, cx))),
            );
        }
        let mut panel = v_flex()
            .gap_2()
            .pt_2()
            .border_t_1()
            .border_color(cx.theme().border)
            .child(
                h_flex()
                    .justify_between()
                    .items_center()
                    .child(Label::new(form.title.clone()))
                    .child(
                        h_flex()
                            .gap_1()
                            .child(
                                Button::new("save-props")
                                    .primary()
                                    .small()
                                    .label("Save")
                                    .on_click(cx.listener(|this, _, window, cx| {
                                        this.save_properties(window, cx);
                                    })),
                            )
                            .child(
                                Button::new("close-props")
                                    .ghost()
                                    .xsmall()
                                    .label("×")
                                    .on_click(cx.listener(|this, _, _, cx| {
                                        this.show_properties = false;
                                        cx.notify();
                                    })),
                            ),
                    ),
            )
            .child(row(
                "Package name:",
                Input::new(&self.prop_package).into_any_element(),
            ));
        if form.is_file {
            panel = panel.child(row(
                "File name:",
                Input::new(&self.prop_filename).into_any_element(),
            ));
        }
        panel = panel
            .child(row("Save to:", folder_row.into_any_element()))
            .child(row(
                "Archive Password:",
                h_flex()
                    .gap_2()
                    .items_center()
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .child(Input::new(&self.prop_password)),
                    )
                    .child(Self::auto_extract_menu(form.auto_extract, cx))
                    .into_any_element(),
            ));
        Some(panel)
    }

    fn views_sidebar(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let types = GrabberViews::file_type_counts(&self.staged);
        let mut type_section = v_flex().gap_1().child(
            Checkbox::new("views-file-types")
                .label("File Types")
                .checked(self.state.views.file_types_enabled)
                .on_click(cx.listener(|this, checked: &bool, _, cx| {
                    this.state.views.file_types_enabled = *checked;
                    this.reload_grabber(cx);
                    cx.notify();
                })),
        );
        if self.state.views.file_types_enabled {
            for (ix, (ft, count)) in types.into_iter().enumerate() {
                let visible = self.state.views.is_type_visible(ft);
                type_section = type_section.child(
                    h_flex()
                        .pl_4()
                        .justify_between()
                        .items_center()
                        .gap_2()
                        .child(
                            h_flex()
                                .gap_1()
                                .items_center()
                                .child(
                                    Icon::new(file_type_icon(ft))
                                        .size_4()
                                        .text_color(cx.theme().muted_foreground),
                                )
                                .child(
                                    Checkbox::new(("views-ft", ix))
                                        .label(file_type_label(ft))
                                        .checked(visible)
                                        .on_click(cx.listener(
                                            move |this, checked: &bool, _, cx| {
                                                this.state.views.set_type_visible(ft, *checked);
                                                this.reload_grabber(cx);
                                                cx.notify();
                                            },
                                        )),
                                ),
                        )
                        .child(Label::new(count.to_string()).id(("views-ft-count", ix))),
                );
            }
        }
        v_flex()
            .id("views-sidebar")
            .w(px(230.))
            .h_full()
            .overflow_y_scroll()
            .gap_3()
            .pl_3()
            .border_l_1()
            .border_color(cx.theme().border)
            .child(
                h_flex()
                    .justify_between()
                    .items_center()
                    .child(Label::new("Views"))
                    .child(
                        Button::new("close-views")
                            .ghost()
                            .xsmall()
                            .label("×")
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.show_views = false;
                                cx.notify();
                            })),
                    ),
            )
            .child(type_section)
            .child(self.views_hoster_section(cx))
    }

    fn views_hoster_section(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let hosters = GrabberViews::hoster_counts(&self.staged);
        let mut host_section = v_flex().gap_1().child(
            Checkbox::new("views-hosters")
                .label("Hoster")
                .checked(self.state.views.hosters_enabled)
                .on_click(cx.listener(|this, checked: &bool, _, cx| {
                    this.state.views.hosters_enabled = *checked;
                    this.reload_grabber(cx);
                    cx.notify();
                })),
        );
        if self.state.views.hosters_enabled {
            for (ix, (host, count)) in hosters.into_iter().enumerate() {
                let visible = self.state.views.is_hoster_visible(&host);
                let host_click = host.clone();
                host_section = host_section.child(
                    h_flex()
                        .pl_4()
                        .justify_between()
                        .items_center()
                        .gap_2()
                        .child(
                            h_flex()
                                .flex_1()
                                .min_w_0()
                                .overflow_hidden()
                                .gap_1()
                                .items_center()
                                .child(host_icon(&host, &self.favicons))
                                .child(
                                    Checkbox::new(("views-host", ix))
                                        .label(host)
                                        .checked(visible)
                                        .on_click(cx.listener(
                                            move |this, checked: &bool, _, cx| {
                                                this.state
                                                    .views
                                                    .set_hoster_visible(&host_click, *checked);
                                                this.reload_grabber(cx);
                                                cx.notify();
                                            },
                                        )),
                                ),
                        )
                        .child(Label::new(count.to_string()).id(("views-host-count", ix))),
                );
            }
        }
        host_section
    }

    fn overview_panel(
        &self,
        for_downloads: bool,
        cx: &mut Context<Self>,
    ) -> Option<impl IntoElement> {
        if !self.ui_prefs.show_overview {
            return None;
        }
        let table = if for_downloads {
            &self.downloads
        } else {
            &self.grabber
        };
        let stats = table.read(cx).delegate().tree.overview();
        let muted = cx.theme().muted_foreground;
        let cell = |id: &'static str, label: &'static str, value: String| {
            h_flex()
                .gap_2()
                .w(px(190.))
                .justify_between()
                .child(
                    div()
                        .text_color(muted)
                        .child(Label::new(label).id((id, 0usize))),
                )
                .child(Label::new(value).id((id, 1usize)))
        };
        let (row1, row2) = if for_downloads {
            (
                h_flex()
                    .gap_6()
                    .child(cell("ov-pkg", "Package(s):", stats.packages.to_string()))
                    .child(cell("ov-bytes", "Total Bytes:", stats.total_bytes_label()))
                    .child(cell("ov-loaded", "Loaded:", stats.loaded_bytes_label()))
                    .child(cell("ov-speed", "Speed:", stats.speed_label())),
                h_flex()
                    .gap_6()
                    .child(cell("ov-links", "Link(s):", stats.links.to_string()))
                    .child(cell("ov-rem", "Remaining:", stats.remaining_bytes_label()))
                    .child(cell("ov-eta", "ETA:", stats.eta_label()))
                    .child(cell("ov-host", "Hoster(s):", stats.hosters.to_string())),
            )
        } else {
            (
                h_flex()
                    .gap_6()
                    .child(cell("ov-pkg", "Package(s):", stats.packages.to_string()))
                    .child(cell("ov-bytes", "Total Bytes:", stats.total_bytes_label()))
                    .child(cell("ov-host", "Hoster(s):", stats.hosters.to_string()))
                    .child(cell(
                        "ov-unk",
                        "Unknown Status:",
                        stats.unknown_status.to_string(),
                    )),
                h_flex()
                    .gap_6()
                    .child(cell("ov-links", "Link(s):", stats.links.to_string()))
                    .child(cell("ov-on", "Online:", stats.online.to_string()))
                    .child(cell("ov-off", "Offline:", stats.offline.to_string())),
            )
        };
        let scope = if stats.selected { "Selected" } else { "All" };
        Some(
            v_flex()
                .gap_1()
                .pt_2()
                .border_t_1()
                .border_color(cx.theme().border)
                .child(
                    h_flex()
                        .justify_between()
                        .items_center()
                        .child(
                            h_flex()
                                .gap_2()
                                .items_center()
                                .child(Label::new("Overview").id("overview-title"))
                                .child(
                                    div()
                                        .text_color(muted)
                                        .child(Label::new(scope).id("overview-scope")),
                                ),
                        )
                        .child(
                            Button::new("close-overview")
                                .ghost()
                                .xsmall()
                                .label("×")
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.set_show_overview(false, cx);
                                })),
                        ),
                )
                .child(row1)
                .child(row2),
        )
    }

    fn search_bar(&self, kind: Kind, cx: &Context<Self>) -> impl IntoElement {
        let (input, table) = match kind {
            Kind::Downloads => (&self.download_search, &self.downloads),
            Kind::Grabber => (&self.grabber_search, &self.grabber),
        };
        let counts = table.read(cx).delegate().tree.match_counts();
        h_flex()
            .gap_2()
            .child(div().w(px(280.)).child(Input::new(input).cleanable(true)))
            .children(counts.map(|(shown, total)| Label::new(format!("{shown} / {total} links"))))
    }

    fn downloads_view(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let mut view = v_flex()
            .size_full()
            .gap_2()
            .child(
                h_flex()
                    .gap_2()
                    .child(self.search_bar(Kind::Downloads, cx))
                    .child(div().flex_1())
                    .child(
                        Button::new("toggle-dl-overview")
                            .ghost()
                            .small()
                            .label(if self.ui_prefs.show_overview {
                                "Hide Overview"
                            } else {
                                "Show Overview"
                            })
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.set_show_overview(!this.ui_prefs.show_overview, cx);
                            })),
                    )
                    .child(
                        Button::new("toggle-dl-props")
                            .ghost()
                            .small()
                            .label(if self.show_properties {
                                "Hide Properties"
                            } else {
                                "Show Properties"
                            })
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.show_properties = !this.show_properties;
                                cx.notify();
                            })),
                    ),
            )
            .child(
                div()
                    .flex_1()
                    .min_h_0()
                    .child(DataTable::new(&self.downloads)),
            );
        if let Some(panel) = self.properties_panel(true, cx) {
            view = view.child(panel);
        }
        if let Some(panel) = self.overview_panel(true, cx) {
            view = view.child(panel);
        }
        view
    }

    fn grabber_view(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let mut left = v_flex()
            .flex_1()
            .h_full()
            .min_w_0()
            .min_h_0()
            .gap_2()
            .child(self.search_bar(Kind::Grabber, cx))
            .child(
                div()
                    .flex_1()
                    .min_h_0()
                    .child(DataTable::new(&self.grabber)),
            );
        if let Some(panel) = self.properties_panel(false, cx) {
            left = left.child(panel);
        }
        let mut content = div()
            .flex()
            .flex_row()
            .items_stretch()
            .flex_1()
            .min_h_0()
            .gap_3()
            .child(left);
        if self.show_views {
            content = content.child(self.views_sidebar(cx));
        }
        let mut view = v_flex()
            .size_full()
            .gap_2()
            .child(
                h_flex()
                    .gap_2()
                    .items_center()
                    .child(
                        Button::new("confirm-selected")
                            .label("Confirm selected")
                            .on_click(cx.listener(|this, _, _, cx| this.confirm_selected(cx))),
                    )
                    .child(
                        Button::new("confirm-all")
                            .primary()
                            .label("Confirm all")
                            .on_click(cx.listener(|this, _, _, cx| this.confirm_visible(cx))),
                    )
                    .child(div().flex_1())
                    .child(
                        Button::new("toggle-lg-overview")
                            .ghost()
                            .small()
                            .label(if self.ui_prefs.show_overview {
                                "Hide Overview"
                            } else {
                                "Show Overview"
                            })
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.set_show_overview(!this.ui_prefs.show_overview, cx);
                            })),
                    )
                    .child(
                        Button::new("toggle-lg-props")
                            .ghost()
                            .small()
                            .label(if self.show_properties {
                                "Hide Properties"
                            } else {
                                "Show Properties"
                            })
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.show_properties = !this.show_properties;
                                cx.notify();
                            })),
                    )
                    .child(
                        Button::new("toggle-views")
                            .ghost()
                            .small()
                            .label(if self.show_views {
                                "Hide Views"
                            } else {
                                "Show Views"
                            })
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.show_views = !this.show_views;
                                cx.notify();
                            })),
                    ),
            )
            .child(content);
        if let Some(panel) = self.overview_panel(false, cx) {
            view = view.child(panel);
        }
        view
    }

    fn plugin_section(&self, cx: &mut Context<Self>) -> impl IntoElement {
        h_flex()
            .gap_2()
            .items_center()
            .child(
                Switch::new("plugin-auto-update")
                    .label("Update plugins automatically")
                    .checked(self.state.plugin_auto_update)
                    .on_click(cx.listener(|this, checked: &bool, _, cx| {
                        this.set_plugin_auto_update(*checked, cx);
                    })),
            )
            .child(
                Button::new("check-plugins")
                    .label("Check for plugin updates now")
                    .on_click(cx.listener(|this, _, _, cx| this.check_plugin_updates(cx))),
            )
    }

    fn api_settings_section(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let mut section = v_flex()
            .gap_2()
            .child(
                Checkbox::new("serve-api")
                    .label("Serve API (applies on restart)")
                    .checked(self.form.api_enabled)
                    .on_click(cx.listener(|this, checked: &bool, _, cx| {
                        this.form.api_enabled = *checked;
                        cx.notify();
                    })),
            )
            .child(
                v_flex()
                    .gap_1()
                    .child(Label::new("API bind address"))
                    .child(Input::new(&self.api_bind)),
            );
        if let Some(path) = &self.token_path {
            let path_str = path.display().to_string();
            let copy_value = path_str.clone();
            section = section.child(
                h_flex()
                    .gap_2()
                    .items_center()
                    .child(Label::new(format!("API token file: {path_str}")))
                    .child(Button::new("copy-token-path").label("Copy").on_click(
                        move |_, _, cx| {
                            cx.write_to_clipboard(ClipboardItem::new_string(copy_value.clone()));
                        },
                    )),
            );
        }
        section
    }

    fn clicknload_toggle(&self, cx: &mut Context<Self>) -> impl IntoElement {
        Checkbox::new("clicknload")
            .label("Click'n'Load listener (127.0.0.1:9666, applies after restart)")
            .checked(self.form.clicknload_enabled)
            .on_click(cx.listener(|this, checked: &bool, _, cx| {
                this.form.clicknload_enabled = *checked;
                cx.notify();
            }))
    }

    fn pixeldrain_toggle(&self, cx: &mut Context<Self>) -> impl IntoElement {
        Checkbox::new("pixeldrain-proxy")
            .label("Pixeldrain: download through the pixeldrain.eu.cc proxy when no account is set")
            .checked(self.form.pixeldrain_proxy)
            .on_click(cx.listener(|this, checked: &bool, _, cx| {
                this.form.pixeldrain_proxy = *checked;
                cx.notify();
            }))
    }

    fn keep_awake_toggle(&self, cx: &mut Context<Self>) -> impl IntoElement {
        Checkbox::new("keep-awake")
            .label("Keep the computer awake while downloading")
            .checked(self.form.keep_awake_while_downloading)
            .on_click(cx.listener(|this, checked: &bool, _, cx| {
                this.form.keep_awake_while_downloading = *checked;
                cx.notify();
            }))
    }

    fn folder_watch_section(&self, cx: &mut Context<Self>) -> impl IntoElement {
        v_flex()
            .gap_2()
            .child(
                Checkbox::new("folder-watch")
                    .label("Watch folder for link lists and containers")
                    .checked(self.form.folder_watch_enabled)
                    .on_click(cx.listener(|this, checked: &bool, _, cx| {
                        this.form.folder_watch_enabled = *checked;
                        cx.notify();
                    })),
            )
            .child(
                v_flex()
                    .gap_1()
                    .child(Label::new("Watched folder (empty = default)"))
                    .child(Input::new(&self.watch_folder)),
            )
    }

    fn hoster_rules_section(&self) -> impl IntoElement {
        v_flex()
            .gap_1()
            .child(Label::new(
                "Hoster rules (one per line: domain chunks=N parallel=N)",
            ))
            .child(Textarea::new(&self.hoster_rules))
    }

    fn schedule_section(&self) -> impl IntoElement {
        v_flex()
            .gap_1()
            .child(Label::new(
                "Scheduler (one per line: HH:MM [daily|weekdays|weekends|mon,tue,…] \
                 start|pause|speed=500k|speed=off)",
            ))
            .child(Textarea::new(&self.schedule))
    }

    fn proxies_section(&self) -> impl IntoElement {
        v_flex()
            .gap_1()
            .child(Label::new(
                "Proxies (one per line: socks5://host:1080 [domain …]; no domain = all traffic)",
            ))
            .child(Textarea::new(&self.proxies))
    }

    fn collision_picker(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let entity = cx.entity();
        let current = self.form.collision;
        Button::new("collision")
            .label(collision_label(current))
            .dropdown_menu(move |mut menu, _, _| {
                for policy in COLLISION_POLICIES {
                    let entity = entity.clone();
                    menu = menu.item(
                        PopupMenuItem::new(collision_label(policy))
                            .checked(policy == current)
                            .on_click(move |_, _, cx| {
                                entity.update(cx, |this, cx| {
                                    this.form.collision = policy;
                                    cx.notify();
                                });
                            }),
                    );
                }
                menu
            })
    }

    fn settings_view(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let collision = self.collision_picker(cx);
        let field = |label: &'static str, input: &Entity<InputState>| {
            v_flex()
                .gap_1()
                .child(Label::new(label).id(label))
                .child(Input::new(input))
        };
        let mut dir_row = h_flex()
            .gap_2()
            .child(div().flex_1().child(Input::new(&self.dir)));
        if self.form.can_browse_download_dir() {
            dir_row = dir_row.child(
                Button::new("browse")
                    .label("Browse…")
                    .on_click(cx.listener(|_, _, window, cx| Self::browse_folder(window, cx))),
            );
        }
        let mut view = v_flex()
            .gap_3()
            .max_w(px(560.))
            .child(self.appearance_section(cx))
            .child(
                v_flex()
                    .gap_1()
                    .child(Label::new("Download folder"))
                    .child(dir_row),
            )
            .child(
                Checkbox::new("subfolder-by-package")
                    .label("Create subfolder by package name (<fd:packagename>)")
                    .checked(self.form.subfolder_by_package)
                    .on_click(cx.listener(|this, checked: &bool, _, cx| {
                        this.form.subfolder_by_package = *checked;
                        cx.notify();
                    })),
            )
            .child(
                Checkbox::new("deep-analyze-unknown-html")
                    .label("Auto deep-analyze unrecognized HTML pages")
                    .checked(self.form.deep_analyze_unknown_html)
                    .on_click(cx.listener(|this, checked: &bool, _, cx| {
                        this.form.deep_analyze_unknown_html = *checked;
                        cx.notify();
                    })),
            )
            .child(self.special_packages_section(cx))
            .child(field("Max concurrent downloads", &self.max_concurrent))
            .child(field("Max chunks per download", &self.max_chunks))
            .child(
                v_flex()
                    .gap_1()
                    .child(Label::new("When the file already exists"))
                    .child(collision),
            )
            .child(
                Checkbox::new("auto-extract")
                    .label("Extract archives after download")
                    .checked(self.form.auto_extract)
                    .on_click(cx.listener(|this, checked: &bool, _, cx| {
                        this.form.auto_extract = *checked;
                        cx.notify();
                    })),
            )
            .child(
                v_flex()
                    .gap_1()
                    .child(Label::new("Archive passwords (one per line)"))
                    .child(Textarea::new(&self.passwords)),
            )
            .child(field("DLC key service URL (optional)", &self.dlc_url))
            .child(self.hoster_rules_section())
            .child(self.schedule_section())
            .child(self.proxies_section())
            .child(self.clicknload_toggle(cx))
            .child(self.keep_awake_toggle(cx))
            .child(self.pixeldrain_toggle(cx))
            .child(self.folder_watch_section(cx))
            .child(self.plugin_section(cx));
        if self.form.show_api_settings() {
            view = view.child(self.api_settings_section(cx));
        }
        let view = view
            .child(Label::new(
                "Max chunks, hoster rules and the existing-file rule apply to downloads started \
                 after saving; the folder also moves LinkGrabber packages still on the default folder.",
            ))
            .child(
                Button::new("save-settings")
                    .primary()
                    .label("Save")
                    .on_click(cx.listener(|this, _, window, cx| this.save_settings(window, cx))),
            );
        div()
            .id("settings-scroll")
            .size_full()
            .overflow_y_scroll()
            .child(view)
    }

    fn special_packages_section(&self, cx: &mut Context<Self>) -> impl IntoElement {
        v_flex()
            .gap_2()
            .child(
                Checkbox::new("various-package-enabled")
                    .label("Group small packages into \"Various Files\"")
                    .checked(self.form.various_package_enabled)
                    .on_click(cx.listener(|this, checked: &bool, _, cx| {
                        this.form.various_package_enabled = *checked;
                        cx.notify();
                    })),
            )
            .child(
                v_flex()
                    .gap_1()
                    .child(Label::new("Various Files link limit (0 disables)"))
                    .child(Input::new(&self.various_limit)),
            )
            .child(
                Checkbox::new("offline-package-enabled")
                    .label("Group unmatched offline links into \"Offline Files\"")
                    .checked(self.form.offline_package_enabled)
                    .on_click(cx.listener(|this, checked: &bool, _, cx| {
                        this.form.offline_package_enabled = *checked;
                        cx.notify();
                    })),
            )
    }

    fn status_bar(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let state = &self.state;
        let (token_count, oldest_token) = pending_token_captchas(&state.captchas);
        let mut bar = StatusBar::new().left(Label::new(format!(
            "{} · {} active",
            format_rate(state.speed),
            state.active
        )));
        if let Some(crawl_text) = crawler_label(&state.crawler) {
            bar = bar.left(
                h_flex()
                    .gap_2()
                    .items_center()
                    .child(Spinner::new().xsmall())
                    .child(Label::new(crawl_text))
                    .child(
                        Button::new("cancel-crawl")
                            .xsmall()
                            .label("Stop")
                            .on_click(cx.listener(|this, _, _, cx| this.cancel_crawl(cx))),
                    ),
            );
        }
        bar = bar.left(Label::new(state.last_error.clone().unwrap_or_default()));
        if let Some(release) = &state.release {
            let url = release.url.clone();
            bar = bar.left(
                Button::new("open-release")
                    .label("Open release page")
                    .on_click(move |_, _, cx| cx.open_url(&url)),
            );
        }
        if token_count > 0
            && let Some(token) = oldest_token
        {
            let token_id = token.id.clone();
            bar =
                bar.left(
                    h_flex()
                        .gap_2()
                        .items_center()
                        .child(Label::new(format!(
                            "{token_count} token CAPTCHA(s) waiting for an API client"
                        )))
                        .child(Button::new("skip-token-captcha").label("Skip").on_click(
                            cx.listener(move |this, _, _, cx| {
                                this.solve_captcha(token_id.clone(), None, cx);
                            }),
                        )),
                );
        }
        if !state.remote {
            bar = bar.right(
                Switch::new("shutdown-when-done")
                    .label("Shut down when done")
                    .checked(self.core.shutdown_when_done())
                    .on_click(cx.listener(|this, armed: &bool, _, cx| {
                        this.core.set_shutdown_when_done(*armed);
                        cx.notify();
                    })),
            );
        }
        bar.right(
            Switch::new("clipboard-monitor")
                .label("Clipboard monitor")
                .checked(state.clipboard_monitor)
                .on_click(cx.listener(|this, checked: &bool, _, cx| {
                    this.set_clipboard_monitor(*checked, cx);
                })),
        )
    }
}

const fn file_type_icon(ft: FileType) -> IconName {
    match ft {
        FileType::Video => IconName::Play,
        FileType::Audio => IconName::Mic,
        FileType::Archive => IconName::Inbox,
        FileType::Image => IconName::Frame,
        FileType::Document => IconName::FileText,
        FileType::Executable => IconName::SquareTerminal,
        FileType::Subtitle => IconName::BookOpen,
        FileType::Hash => IconName::Asterisk,
        FileType::Unknown => IconName::File,
    }
}

fn decode_captcha_image(mime: &str, data_base64: &str) -> Option<Arc<Image>> {
    let format = match mime.split(';').next()?.trim().to_ascii_lowercase().as_str() {
        "image/png" => ImageFormat::Png,
        "image/jpeg" | "image/jpg" => ImageFormat::Jpeg,
        "image/gif" => ImageFormat::Gif,
        "image/webp" => ImageFormat::Webp,
        "image/bmp" => ImageFormat::Bmp,
        _ => return None,
    };
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data_base64.trim())
        .ok()?;
    Some(Arc::new(Image::from_bytes(format, bytes)))
}

fn make_tree_table(
    kind: Kind,
    config: &AppConfig,
    remote: bool,
    favicons: &FaviconMap,
    me: &gpui_kit::WeakEntity<Shell>,
    window: &mut Window,
    cx: &mut Context<Shell>,
) -> Table {
    let (hidden, expanded) = match kind {
        Kind::Downloads => (
            config.hidden_download_columns.clone(),
            config.expanded_download_packages.clone(),
        ),
        Kind::Grabber => (
            config.hidden_grabber_columns.clone(),
            config.expanded_grabber_packages.clone(),
        ),
    };
    let delegate = TreeTable::new(
        kind,
        remote,
        hidden,
        expanded,
        Arc::clone(favicons),
        me.clone(),
    );
    cx.new(|cx| {
        TableState::new(delegate, window, cx)
            .col_selectable(false)
            .select_on_modifier_click(false)
    })
}

fn search_input(window: &mut Window, cx: &mut Context<Shell>) -> Entity<InputState> {
    cx.new(|cx| {
        InputState::new(window, cx)
            .placeholder("Search name, URL or hoster")
            .clean_on_escape()
    })
}

fn load_table(table: &Table, groups: Vec<Group>, cx: &mut Context<Shell>) {
    table.update(cx, |table, cx| {
        let selected = table.selected_row();
        let lead = table.delegate_mut().tree.set_groups(groups, selected);
        sync_table_lead(table, lead, cx);
    });
}

impl Render for Shell {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        self.sync_captcha_dialog(window, cx);
        if self.pixeldrain_notice == Notice::Pending {
            self.open_pixeldrain_notice(window, cx);
        }
        self.sync_properties_if_needed(window, cx);
        let body = match self.state.tab {
            0 => self.downloads_view(cx).into_any_element(),
            LINKGRABBER_TAB => self.grabber_view(cx).into_any_element(),
            ACCOUNTS_TAB => self.accounts_view(cx).into_any_element(),
            _ => self.settings_view(cx).into_any_element(),
        };
        v_flex()
            .size_full()
            .track_focus(&self.focus_handle)
            .bg(cx.theme().background)
            .text_color(cx.theme().foreground)
            .on_action(cx.listener(Self::on_remove_key))
            .on_action(cx.listener(Self::on_confirm_key))
            .on_action(cx.listener(Self::on_confirm_and_start_key))
            .on_action(cx.listener(Self::on_copy_key))
            .on_action(cx.listener(Self::on_paste_key))
            .on_action(cx.listener(Self::on_paste_deep_key))
            .on_action(cx.listener(Self::on_select_all))
            .on_action(cx.listener(Self::on_rename_key))
            .on_action(cx.listener(Self::on_open_folder_key))
            .on_action(cx.listener(Self::on_clear_or_remove_finished_key))
            .on_action(cx.listener(Self::on_open_add_links))
            .on_action(cx.listener(|_, _: &OpenContainer, _, cx| Self::pick_containers(cx)))
            .on_action(cx.listener(Self::on_start_all))
            .on_action(cx.listener(Self::on_pause_all))
            .on_action(cx.listener(Self::on_switch_downloads))
            .on_action(cx.listener(Self::on_switch_grabber))
            .on_action(cx.listener(Self::on_switch_accounts))
            .on_action(cx.listener(Self::on_switch_settings))
            .on_action(cx.listener(Self::on_toggle_clipboard_monitor))
            .on_action(cx.listener(Self::on_toggle_views))
            .on_action(cx.listener(Self::on_toggle_properties))
            .on_action(cx.listener(Self::on_cancel_crawl))
            .on_action(cx.listener(|_, _: &ShowShortcuts, window, cx| {
                Self::open_shortcuts_dialog(window, cx);
            }))
            .on_action(cx.listener(Self::on_shift_up))
            .on_action(cx.listener(Self::on_shift_down))
            .on_action(cx.listener(Self::on_shift_first))
            .on_action(cx.listener(Self::on_shift_last))
            .on_action(cx.listener(Self::on_shift_page_up))
            .on_action(cx.listener(Self::on_shift_page_down))
            .on_action(cx.listener(Self::on_cursor_up))
            .on_action(cx.listener(Self::on_cursor_down))
            .on_action(cx.listener(Self::on_toggle_selected))
            .on_action(cx.listener(Self::on_tree_collapse))
            .on_action(cx.listener(Self::on_tree_expand))
            .on_action(cx.listener(Self::on_move_up))
            .on_action(cx.listener(Self::on_move_down))
            .on_action(cx.listener(Self::on_move_top))
            .on_action(cx.listener(Self::on_move_bottom))
            .on_action(cx.listener(|this, _: &FocusSearch, window, cx| {
                let input = match this.state.tab {
                    0 => &this.download_search,
                    LINKGRABBER_TAB => &this.grabber_search,
                    _ => return,
                };
                input.update(cx, |input, cx| input.focus(window, cx));
            }))
            .on_drop(cx.listener(|this, paths: &ExternalPaths, _, cx| {
                this.add_containers(paths.paths().to_vec(), cx);
            }))
            .child(self.toolbar(cx))
            .child(
                TabBar::new("tabs")
                    .selected_index(self.state.tab)
                    .on_click(cx.listener(|this, ix: &usize, _, cx| {
                        this.state.tab = *ix;
                        cx.notify();
                    }))
                    .children(tab_labels(&self.state.crawler)),
            )
            .child(div().flex_1().min_h_0().p_4().child(body))
            .child(self.status_bar(cx))
    }
}
