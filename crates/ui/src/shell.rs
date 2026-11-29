//! Main window: toolbar, tabs with one-line summaries, status bar.

use std::fmt::Display;
use std::future::Future;

use fetchdeck_core::client::{CoreClient, CoreError};
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::label::Label;
use gpui_kit::component::menu::{DropdownMenu, PopupMenuItem};
use gpui_kit::component::status_bar::StatusBar;
use gpui_kit::component::switch::Switch;
use gpui_kit::component::tab::TabBar;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::{Context, IntoElement, ParentElement, Render, Styled, Window, div};
use tokio::runtime::Handle;
use tokio::sync::broadcast::error::RecvError;

use crate::state::{
    LINKGRABBER_TAB, SPEED_PRESETS, ShellState, TABS, Update, custom_limit, format_rate,
    limit_label,
};

pub struct Shell {
    core: CoreClient,
    rt: Handle,
    state: ShellState,
}

impl Shell {
    pub fn new(core: CoreClient, rt: Handle, cx: &mut Context<Self>) -> Self {
        let shell = Self {
            core,
            rt,
            state: ShellState::default(),
        };
        shell.listen(cx);
        shell.refresh(cx);
        shell
    }

    /// Runs `fut` on the tokio runtime (it owns the reactor), then `done` on the UI thread.
    fn call<T, E>(
        &self,
        cx: &mut Context<Self>,
        fut: impl Future<Output = Result<T, E>> + Send + 'static,
        done: impl FnOnce(&mut Self, T) + 'static,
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
                    Ok(value) => done(this, value),
                    Err(e) => this.state.last_error = Some(e),
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn listen(&self, cx: &mut Context<Self>) {
        let mut events = self.core.subscribe();
        cx.spawn(async move |this, cx| {
            loop {
                let update = match events.recv().await {
                    Ok(event) => this.update(cx, |this, _| this.state.apply(&event)),
                    Err(RecvError::Lagged(_)) => Ok(Update::Refresh),
                    Err(RecvError::Closed) => break,
                };
                let alive = match update {
                    Ok(Update::Nothing) => Ok(()),
                    Ok(Update::Redraw) => this.update(cx, |_, cx| cx.notify()),
                    Ok(Update::Refresh) => this.update(cx, |this, cx| this.refresh(cx)),
                    Err(e) => Err(e),
                };
                if alive.is_err() {
                    break;
                }
            }
        })
        .detach();
    }

    fn refresh(&self, cx: &mut Context<Self>) {
        let core = self.core.clone();
        self.call(
            cx,
            async move {
                let downloads = core.downloads().await?;
                let staged = core.link_grabber().await?;
                Ok::<_, CoreError>((downloads, staged, core.config().await))
            },
            |this, (downloads, staged, config)| this.state.load(&downloads, &staged, &config),
        );
    }

    fn add_links_from_clipboard(&self, cx: &mut Context<Self>) {
        let core = self.core.clone();
        self.call(
            cx,
            async move {
                // arboard's Clipboard is not Send-safe everywhere: create and use it on one blocking thread.
                let text = tokio::task::spawn_blocking(|| {
                    arboard::Clipboard::new().and_then(|mut c| c.get_text())
                })
                .await
                .map_err(|e| e.to_string())?
                .map_err(|e| format!("clipboard: {e}"))?;
                core.add_links(&text).await.map_err(|e| e.to_string())
            },
            |this, _| this.state.tab = LINKGRABBER_TAB,
        );
    }

    fn set_speed_limit(&self, limit: Option<u64>, cx: &mut Context<Self>) {
        let core = self.core.clone();
        self.call(
            cx,
            async move { core.set_speed_limit(limit).await },
            move |this, ()| this.state.speed_limit = limit,
        );
    }

    fn set_clipboard_monitor(&self, enabled: bool, cx: &mut Context<Self>) {
        let core = self.core.clone();
        self.call(
            cx,
            async move { core.set_clipboard_monitor(enabled).await },
            move |this, ()| this.state.clipboard_monitor = enabled,
        );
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
                    .on_click(cx.listener(|this, _, _, cx| {
                        let core = this.core.clone();
                        this.call(cx, async move { core.start_all().await }, |_, ()| {});
                    })),
            )
            .child(
                Button::new("pause")
                    .label("Pause")
                    .on_click(cx.listener(|this, _, _, cx| {
                        let core = this.core.clone();
                        this.call(
                            cx,
                            async move {
                                core.pause_all().await;
                                Ok::<_, CoreError>(())
                            },
                            |_, ()| {},
                        );
                    })),
            )
            .child(
                Button::new("add-links")
                    .label("Add Links")
                    .on_click(cx.listener(|this, _, _, cx| this.add_links_from_clipboard(cx))),
            )
            .child(speed)
    }

    fn status_bar(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let state = &self.state;
        StatusBar::new()
            .left(Label::new(format!(
                "{} · {} active",
                format_rate(state.speed),
                state.active
            )))
            .left(Label::new(state.last_error.clone().unwrap_or_default()))
            .right(
                Switch::new("clipboard-monitor")
                    .label("Clipboard monitor")
                    .checked(state.clipboard_monitor)
                    .on_click(cx.listener(|this, checked: &bool, _, cx| {
                        this.set_clipboard_monitor(*checked, cx);
                    })),
            )
    }
}

impl Render for Shell {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let summary = match self.state.tab {
            0 => self.state.downloads.clone(),
            LINKGRABBER_TAB => self.state.grabber.clone(),
            _ => self.state.settings.clone(),
        };
        v_flex()
            .size_full()
            .child(self.toolbar(cx))
            .child(
                TabBar::new("tabs")
                    .selected_index(self.state.tab)
                    .on_click(cx.listener(|this, ix: &usize, _, cx| {
                        this.state.tab = *ix;
                        cx.notify();
                    }))
                    .children(TABS),
            )
            .child(div().flex_1().p_4().child(Label::new(summary)))
            .child(self.status_bar(cx))
    }
}
