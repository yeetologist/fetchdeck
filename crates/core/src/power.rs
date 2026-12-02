use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;

#[must_use]
pub(crate) const fn keep_awake(setting: bool, downloading: bool) -> bool {
    setting && downloading
}

#[must_use]
pub(crate) const fn queue_finished(active: usize, queued: usize) -> bool {
    active == 0 && queued == 0
}

pub(crate) struct Handle {
    wanted: Arc<AtomicBool>,
    wake: mpsc::Sender<()>,
}

impl Handle {
    pub(crate) fn set(&self, on: bool) {
        if self.wanted.swap(on, Ordering::Relaxed) != on {
            let _ = self.wake.send(());
        }
    }
}

pub(crate) fn spawn(initial: bool) -> Handle {
    let wanted = Arc::new(AtomicBool::new(initial));
    let (wake, changed) = mpsc::channel();
    let followed = Arc::clone(&wanted);
    std::thread::spawn(move || {
        let mut guard: Option<keepawake::KeepAwake> = None;
        loop {
            guard = apply(guard, followed.load(Ordering::Relaxed));
            if changed.recv().is_err() {
                break;
            }
        }
        drop(guard);
    });
    Handle { wanted, wake }
}

fn apply(guard: Option<keepawake::KeepAwake>, on: bool) -> Option<keepawake::KeepAwake> {
    match (on, guard) {
        (true, None) => match keepawake::Builder::default()
            .idle(true)
            .reason("Downloading")
            .app_name("FetchDeck")
            .app_reverse_domain("io.github.yeetologist.fetchdeck")
            .create()
        {
            Ok(created) => Some(created),
            Err(err) => {
                tracing::warn!(%err, "could not keep the computer awake");
                None
            }
        },
        (false, Some(held)) => {
            drop(held);
            None
        }
        (_, guard) => guard,
    }
}

pub(crate) fn system_shutdown() {
    let mut command = shutdown_command();
    tracing::info!(?command, "download queue finished; shutting down");
    if let Err(err) = command.spawn() {
        tracing::warn!(%err, "shutdown command could not start");
    }
}

fn shutdown_command() -> std::process::Command {
    #[cfg(target_os = "windows")]
    {
        let mut command = std::process::Command::new("shutdown");
        command.args(["/s", "/t", "60"]);
        command
    }
    #[cfg(target_os = "macos")]
    {
        let mut command = std::process::Command::new("osascript");
        command.args(["-e", "tell app \"System Events\" to shut down"]);
        command
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let mut command = std::process::Command::new("systemctl");
        command.arg("poweroff");
        command
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keep_awake_needs_both_the_setting_and_a_transfer() {
        assert!(keep_awake(true, true));
        assert!(!keep_awake(true, false), "an idle queue sleeps normally");
        assert!(!keep_awake(false, true), "the setting can switch it off");
        assert!(!keep_awake(false, false));
    }

    #[test]
    fn queue_finished_only_when_nothing_is_left() {
        assert!(queue_finished(0, 0));
        assert!(!queue_finished(1, 0), "a transfer is still running");
        assert!(!queue_finished(0, 1), "an enabled item is still queued");
        assert!(!queue_finished(2, 3));
    }
}
