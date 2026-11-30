//! Protocol tests against a loopback mock: no network, no real API keys.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use fetchdeck_plugin_rt::CaptchaChallenge;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

use super::{
    Protocol, SOLVER_SERVICES, Service, SolverError, balance, base_url, client, service,
    solve_with_poll,
};

const SHORT: Duration = Duration::from_millis(5);

fn image() -> CaptchaChallenge {
    CaptchaChallenge::Image {
        mime: "image/png".to_owned(),
        data_base64: "QUJD".to_owned(),
        hint: None,
    }
}

fn token(provider: &str) -> CaptchaChallenge {
    CaptchaChallenge::Token {
        provider: provider.to_owned(),
        site_key: "SITEKEY".to_owned(),
        page_url: "https://example.test/page".to_owned(),
    }
}

fn soon() -> Instant {
    Instant::now() + Duration::from_secs(5)
}

fn service_of(id: &str) -> Service {
    service(id).expect("known service")
}

/// Replies `script` in order and repeats the last one; records `METHOD target body`.
async fn serve<S: Into<String>>(script: Vec<S>) -> (String, Arc<Mutex<Vec<String>>>) {
    assert!(!script.is_empty(), "script needs at least one reply");
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let base = format!("http://{}", listener.local_addr().expect("addr"));
    let seen = Arc::new(Mutex::new(Vec::new()));
    let script: Arc<Vec<String>> = Arc::new(script.into_iter().map(Into::into).collect());
    let calls = Arc::new(AtomicUsize::new(0));
    let recorded = Arc::clone(&seen);
    tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
            let script = Arc::clone(&script);
            let calls = Arc::clone(&calls);
            let recorded = Arc::clone(&recorded);
            tokio::spawn(async move {
                let Some((head, body)) = read_request(&mut socket).await else {
                    return;
                };
                let mut line = head.lines().next().unwrap_or_default().to_owned();
                if !body.is_empty() {
                    line.push(' ');
                    line.push_str(&String::from_utf8_lossy(&body));
                }
                recorded.lock().expect("seen").push(line);
                let index = calls.fetch_add(1, Ordering::SeqCst).min(script.len() - 1);
                let reply = script[index].as_str();
                let response = format!(
                    "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{reply}",
                    reply.len()
                );
                let _ = socket.write_all(response.as_bytes()).await;
            });
        }
    });
    (base, seen)
}

async fn read_request(socket: &mut TcpStream) -> Option<(String, Vec<u8>)> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    loop {
        let n = socket.read(&mut chunk).await.ok()?;
        if n == 0 {
            return None;
        }
        buf.extend_from_slice(&chunk[..n]);
        let text = String::from_utf8_lossy(&buf);
        let Some(end) = text.find("\r\n\r\n") else {
            continue;
        };
        let head = text[..end].to_owned();
        let length = head
            .lines()
            .find_map(|line| {
                let (name, value) = line.split_once(':')?;
                if name.eq_ignore_ascii_case("content-length") {
                    value.trim().parse::<usize>().ok()
                } else {
                    None
                }
            })
            .unwrap_or(0);
        if buf.len() >= end + 4 + length {
            return Some((head, buf[end + 4..end + 4 + length].to_vec()));
        }
    }
}

#[tokio::test]
async fn two_captcha_balance_reads_funds_and_maps_key_errors() {
    let service = service_of("2captcha");
    let (base, seen) = serve(vec![r#"{"status":1,"request":"12.5"}"#]).await;
    let funds = balance(client(), &service, &base, "TESTKEY")
        .await
        .expect("balance");
    assert!((funds - 12.5).abs() < f64::EPSILON);
    assert!(
        seen.lock().expect("seen")[0].contains("action=getbalance"),
        "balance must use res.php"
    );

    let (base, _) = serve(vec![r#"{"status":0,"request":"ERROR_KEY_DOES_NOT_EXIST"}"#]).await;
    assert_eq!(
        balance(client(), &service, &base, "BAD").await,
        Err(SolverError::InvalidKey)
    );

    let (base, _) = serve(vec![r#"{"status":0,"request":"ERROR_ZERO_BALANCE"}"#]).await;
    assert_eq!(
        balance(client(), &service, &base, "TESTKEY").await,
        Err(SolverError::NoBalance)
    );
}

#[tokio::test]
async fn two_captcha_image_polls_until_ready() {
    let (base, seen) = serve(vec![
        r#"{"status":1,"request":"42"}"#,
        r#"{"status":0,"request":"CAPCHA_NOT_READY"}"#,
        r#"{"status":1,"request":"abc"}"#,
    ])
    .await;
    let answer = solve_with_poll(
        client(),
        &service_of("2captcha"),
        &base,
        "TESTKEY",
        &image(),
        soon(),
        SHORT,
    )
    .await
    .expect("solve");
    assert_eq!(answer, "abc");
    let seen = seen.lock().expect("seen").clone();
    assert!(seen[0].starts_with("POST /in.php"), "{:?}", seen[0]);
    assert!(seen[0].contains("method=base64"), "{:?}", seen[0]);
    assert!(seen[2].contains("action=get"), "{:?}", seen[2]);
}

#[tokio::test]
async fn two_captcha_token_methods_per_provider() {
    for (provider, method, key_param) in [
        ("recaptcha", "userrecaptcha", "googlekey"),
        ("hcaptcha", "hcaptcha", "sitekey"),
        ("turnstile", "turnstile", "sitekey"),
    ] {
        let (base, seen) = serve(vec![
            r#"{"status":1,"request":"7"}"#,
            r#"{"status":1,"request":"TOKEN"}"#,
        ])
        .await;
        let answer = solve_with_poll(
            client(),
            &service_of("2captcha"),
            &base,
            "TESTKEY",
            &token(provider),
            soon(),
            SHORT,
        )
        .await
        .expect("solve");
        assert_eq!(answer, "TOKEN", "{provider}");
        let submitted = seen.lock().expect("seen")[0].clone();
        assert!(
            submitted.contains(&format!("method={method}")),
            "{submitted}"
        );
        assert!(
            submitted.contains(&format!("{key_param}=SITEKEY")),
            "{submitted}"
        );
        assert!(submitted.contains("pageurl="), "{submitted}");
    }
}

#[tokio::test]
async fn create_task_balance_reports_no_funds() {
    let (base, _) = serve(vec![
        r#"{"errorId":1,"errorCode":"ERROR_ZERO_BALANCE","errorDescription":"no funds"}"#,
    ])
    .await;
    assert_eq!(
        balance(client(), &service_of("capsolver"), &base, "TESTKEY").await,
        Err(SolverError::NoBalance)
    );
}

#[tokio::test]
async fn create_task_services_solve_images() {
    for id in ["anti-captcha", "capmonster", "capsolver"] {
        let (base, seen) = serve(vec![
            r#"{"errorId":0,"taskId":9}"#,
            r#"{"errorId":0,"status":"processing"}"#,
            r#"{"errorId":0,"status":"ready","solution":{"text":"xyz"}}"#,
        ])
        .await;
        let answer = solve_with_poll(
            client(),
            &service_of(id),
            &base,
            "TESTKEY",
            &image(),
            soon(),
            SHORT,
        )
        .await
        .expect("solve");
        assert_eq!(answer, "xyz", "{id}");
        let submitted = seen.lock().expect("seen")[0].clone();
        assert!(
            submitted.starts_with("POST /createTask"),
            "{id}: {submitted}"
        );
        assert!(
            submitted.contains("\"ImageToTextTask\""),
            "{id}: {submitted}"
        );
    }
}

#[tokio::test]
async fn create_task_services_use_their_own_task_types() {
    let cases = [
        (
            "anti-captcha",
            "recaptcha",
            "RecaptchaV2TaskProxyless",
            "gRecaptchaResponse",
        ),
        (
            "anti-captcha",
            "hcaptcha",
            "HCaptchaTaskProxyless",
            "gRecaptchaResponse",
        ),
        (
            "anti-captcha",
            "turnstile",
            "TurnstileTaskProxyless",
            "token",
        ),
        (
            "capmonster",
            "recaptcha",
            "RecaptchaV2TaskProxyless",
            "gRecaptchaResponse",
        ),
        (
            "capmonster",
            "hcaptcha",
            "HCaptchaTask",
            "gRecaptchaResponse",
        ),
        ("capmonster", "turnstile", "TurnstileTask", "token"),
        (
            "capsolver",
            "recaptcha",
            "ReCaptchaV2TaskProxyLess",
            "gRecaptchaResponse",
        ),
        (
            "capsolver",
            "hcaptcha",
            "HCaptchaTaskProxyLess",
            "gRecaptchaResponse",
        ),
        (
            "capsolver",
            "turnstile",
            "AntiTurnstileTaskProxyLess",
            "token",
        ),
    ];
    for (id, provider, kind, field) in cases {
        let solution =
            format!(r#"{{"errorId":0,"status":"ready","solution":{{"{field}":"TOKEN"}}}}"#);
        let (base, seen) = serve(vec![r#"{"errorId":0,"taskId":11}"#.to_owned(), solution]).await;
        let answer = solve_with_poll(
            client(),
            &service_of(id),
            &base,
            "TESTKEY",
            &token(provider),
            soon(),
            SHORT,
        )
        .await
        .expect("solve");
        assert_eq!(answer, "TOKEN", "{id}/{provider}");
        let submitted = seen.lock().expect("seen")[0].clone();
        assert!(
            submitted.contains(&format!("\"type\":\"{kind}\"")),
            "{id}/{provider}: {submitted}"
        );
        assert!(
            submitted.contains("\"websiteKey\":\"SITEKEY\""),
            "{id}/{provider}: {submitted}"
        );
        assert!(
            submitted.contains("\"websiteURL\""),
            "{id}/{provider}: {submitted}"
        );
    }
}

#[tokio::test]
async fn unknown_provider_is_unsupported() {
    let error = solve_with_poll(
        client(),
        &service_of("2captcha"),
        "http://127.0.0.1:1",
        "TESTKEY",
        &token("geetest"),
        soon(),
        SHORT,
    )
    .await;
    assert_eq!(error, Err(SolverError::Unsupported));
}

#[tokio::test]
async fn pending_task_past_the_deadline_times_out() {
    let (base, _) = serve(vec![
        r#"{"status":1,"request":"1"}"#,
        r#"{"status":0,"request":"CAPCHA_NOT_READY"}"#,
    ])
    .await;
    let error = solve_with_poll(
        client(),
        &service_of("2captcha"),
        &base,
        "TESTKEY",
        &image(),
        Instant::now() + Duration::from_millis(50),
        Duration::from_millis(10),
    )
    .await;
    assert_eq!(error, Err(SolverError::Timeout));
}

#[test]
fn base_override_only_accepts_urls() {
    let capmonster = service_of("capmonster");
    assert_eq!(base_url(&capmonster, ""), "https://api.capmonster.cloud");
    assert_eq!(base_url(&capmonster, "  "), capmonster.default_base);
    assert_eq!(base_url(&capmonster, "not a url"), capmonster.default_base);
    assert_eq!(
        base_url(&capmonster, "http://127.0.0.1:8080/"),
        "http://127.0.0.1:8080"
    );
    assert_eq!(capmonster.protocol, Protocol::CreateTask);
    assert_eq!(SOLVER_SERVICES.len(), 4);
    assert!(service("nope").is_none());
}
