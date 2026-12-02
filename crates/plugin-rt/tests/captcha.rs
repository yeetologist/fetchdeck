use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use fetchdeck_plugin_rt::{CaptchaChallenge, HostConfig, PluginError, QuickJsHost};

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures")
}

fn short_timeout_config() -> HostConfig {
    HostConfig {
        call_timeout: Duration::from_millis(300),
        memory_limit: 16 * 1024 * 1024,
        allow_private_network: true,
        ..HostConfig::default()
    }
}

#[tokio::test]
async fn delayed_captcha_solver_exceeds_call_timeout_and_succeeds() {
    let host = QuickJsHost::new(fixtures(), short_timeout_config()).await;
    let seen: Arc<Mutex<Option<(String, CaptchaChallenge)>>> = Arc::new(Mutex::new(None));
    let seen_cb = Arc::clone(&seen);
    host.set_captcha_solver(Arc::new(move |plugin_id, challenge| {
        let seen_cb = Arc::clone(&seen_cb);
        Box::pin(async move {
            *seen_cb.lock().expect("lock seen") = Some((plugin_id, challenge));
            tokio::time::sleep(Duration::from_secs(1)).await;
            Ok("abc".to_owned())
        })
    }));

    let resolved = host
        .resolve_download("http://127.0.0.1:1/captcha/x")
        .await
        .expect("resolve with delayed captcha");
    assert!(
        resolved.url.ends_with("?answer=abc"),
        "unexpected resolved url: {}",
        resolved.url
    );

    let (plugin_id, challenge) = seen
        .lock()
        .expect("lock seen")
        .take()
        .expect("solver was called");
    assert_eq!(plugin_id, "test.captcha-hoster");
    assert!(
        matches!(
            challenge,
            CaptchaChallenge::Image { ref mime, .. } if mime == "image/png"
        ),
        "{challenge:?}"
    );
}

#[tokio::test]
async fn missing_captcha_solver_returns_captcha_error() {
    let host = QuickJsHost::new(fixtures(), short_timeout_config()).await;
    let err = host.resolve_download("http://127.0.0.1:1/captcha/x").await;
    assert!(matches!(err, Err(PluginError::Captcha(_))), "{err:?}");
}

#[tokio::test]
async fn skipped_captcha_solver_maps_to_captcha_error() {
    let host = QuickJsHost::new(fixtures(), short_timeout_config()).await;
    host.set_captcha_solver(Arc::new(|_, _| {
        Box::pin(async { Err("captcha skipped".to_owned()) })
    }));

    let err = host.resolve_download("http://127.0.0.1:1/captcha/x").await;
    assert!(
        matches!(err, Err(PluginError::Captcha(ref m)) if m.contains("skipped")),
        "{err:?}"
    );
}

#[tokio::test]
async fn deadline_is_rearmed_after_captcha_wait_and_instance_rebuilds() {
    let host = QuickJsHost::new(fixtures(), short_timeout_config()).await;
    host.set_captcha_solver(Arc::new(|_, _| {
        Box::pin(async {
            tokio::time::sleep(Duration::from_millis(500)).await;
            Ok("abc".to_owned())
        })
    }));

    let err = host
        .resolve_download("http://127.0.0.1:1/captcha/spin")
        .await;
    assert!(matches!(err, Err(PluginError::Timeout)), "{err:?}");

    let after = host
        .resolve_download("http://127.0.0.1:1/captcha/ok")
        .await
        .expect("rebuilt instance resolves normally");
    assert!(after.url.ends_with("?answer=abc"), "{after:?}");
}

#[tokio::test]
async fn probe_mode_rejects_captcha_and_wait_immediately() {
    let host = QuickJsHost::new(fixtures(), short_timeout_config()).await;
    let called = Arc::new(AtomicUsize::new(0));
    let called_clone = Arc::clone(&called);
    host.set_captcha_solver(Arc::new(move |_plugin, _challenge| {
        called_clone.fetch_add(1, Ordering::SeqCst);
        Box::pin(async { Ok("should-not-run".to_owned()) })
    }));

    let captcha_err = host
        .resolve_download_probe("http://127.0.0.1:1/captcha/ok")
        .await
        .expect_err("probe mode rejects captcha");
    assert!(
        matches!(captcha_err, PluginError::Execution(ref m) if m.contains("captcha disabled")),
        "{captcha_err:?}"
    );
    assert_eq!(called.load(Ordering::SeqCst), 0);

    let start = std::time::Instant::now();
    let wait_err = host
        .resolve_download_probe("https://wait-fixture.invalid/file?s=30")
        .await
        .expect_err("probe mode rejects wait");
    assert!(
        matches!(wait_err, PluginError::Execution(ref m) if m.contains("wait disabled")),
        "{wait_err:?}"
    );
    assert!(
        start.elapsed() < Duration::from_secs(2),
        "wait should fail fast, took {:?}",
        start.elapsed()
    );
}
