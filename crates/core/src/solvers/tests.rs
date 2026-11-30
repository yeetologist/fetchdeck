//! Protocol tests against a loopback mock: no network, no real API keys.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use fetchdeck_plugin_rt::CaptchaChallenge;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

use super::{
    Credentials, Protocol, SOLVER_SERVICES, Service, SolverError, balance, base_url, client,
    service, solve_with_poll,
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

/// Token-auth account: the `username` field only ever carries a base override.
fn keyed(key: &str) -> Credentials<'_> {
    Credentials {
        username: "",
        password: key,
    }
}

/// Username+password account.
fn login<'a>(user: &'a str, key: &'a str) -> Credentials<'a> {
    Credentials {
        username: user,
        password: key,
    }
}

/// Replies `script` in order and repeats the last one; records `METHOD target body`.
async fn serve<S: Into<String>>(script: Vec<S>) -> (String, Arc<Mutex<Vec<String>>>) {
    let script = script
        .into_iter()
        .map(|reply| (200u16, reply.into()))
        .collect();
    serve_replies(script).await
}

/// Like [`serve`], but each reply carries an explicit HTTP status code.
async fn serve_replies(script: Vec<(u16, String)>) -> (String, Arc<Mutex<Vec<String>>>) {
    assert!(!script.is_empty(), "script needs at least one reply");
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let base = format!("http://{}", listener.local_addr().expect("addr"));
    let seen = Arc::new(Mutex::new(Vec::new()));
    let script = Arc::new(script);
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
                let (status, reply) = &script[index];
                let response = format!(
                    "HTTP/1.1 {status} OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{reply}",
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
    let funds = balance(client(), &service, &base, keyed("TESTKEY"))
        .await
        .expect("balance");
    assert!((funds - 12.5).abs() < f64::EPSILON);
    assert!(
        seen.lock().expect("seen")[0].contains("action=getbalance"),
        "balance must use res.php"
    );

    let (base, _) = serve(vec![r#"{"status":0,"request":"ERROR_KEY_DOES_NOT_EXIST"}"#]).await;
    assert_eq!(
        balance(client(), &service, &base, keyed("BAD")).await,
        Err(SolverError::InvalidKey)
    );

    let (base, _) = serve(vec![r#"{"status":0,"request":"ERROR_ZERO_BALANCE"}"#]).await;
    assert_eq!(
        balance(client(), &service, &base, keyed("TESTKEY")).await,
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
        keyed("TESTKEY"),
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
            keyed("TESTKEY"),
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
        balance(client(), &service_of("capsolver"), &base, keyed("TESTKEY")).await,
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
            keyed("TESTKEY"),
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
            keyed("TESTKEY"),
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
        keyed("TESTKEY"),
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
        keyed("TESTKEY"),
        &image(),
        Instant::now() + Duration::from_millis(50),
        Duration::from_millis(10),
    )
    .await;
    assert_eq!(error, Err(SolverError::Timeout));
}

#[tokio::test]
async fn death_by_captcha_balance_reads_funds_and_maps_errors() {
    let service = service_of("deathbycaptcha");
    let (base, seen) = serve(vec![
        r#"{"status":0,"balance":455.23,"user":7,"is_banned":false}"#,
    ])
    .await;
    let funds = balance(client(), &service, &base, keyed("TESTKEY"))
        .await
        .expect("balance");
    assert!((funds - 455.23).abs() < f64::EPSILON);
    let first = seen.lock().expect("seen")[0].clone();
    assert!(
        first.starts_with("POST / HTTP/1.1 authtoken=TESTKEY"),
        "{first}"
    );

    // HTTP 403 covers both a rejected token and an empty balance; only the text tells them apart.
    let (base, _) = serve_replies(vec![(
        403,
        r#"{"error":"insufficient balance"}"#.to_owned(),
    )])
    .await;
    assert_eq!(
        balance(client(), &service, &base, keyed("TESTKEY")).await,
        Err(SolverError::NoBalance)
    );

    let (base, _) =
        serve_replies(vec![(403, r#"{"error":"invalid credentials"}"#.to_owned())]).await;
    assert_eq!(
        balance(client(), &service, &base, keyed("BAD")).await,
        Err(SolverError::InvalidKey)
    );
}

#[tokio::test]
async fn death_by_captcha_image_polls_until_ready() {
    let (base, seen) = serve(vec![
        r#"{"status":0,"captcha":42,"is_correct":1,"text":""}"#,
        r#"{"status":0,"captcha":42,"is_correct":1,"text":""}"#,
        r#"{"status":0,"captcha":42,"is_correct":1,"text":"abc"}"#,
    ])
    .await;
    let answer = solve_with_poll(
        client(),
        &service_of("deathbycaptcha"),
        &base,
        keyed("TESTKEY"),
        &image(),
        soon(),
        SHORT,
    )
    .await
    .expect("solve");
    assert_eq!(answer, "abc");
    let seen = seen.lock().expect("seen").clone();
    assert!(seen[0].starts_with("POST /captcha "), "{:?}", seen[0]);
    assert!(
        seen[0].contains("name=\"captchafile\"\r\n\r\nbase64:QUJD"),
        "{:?}",
        seen[0]
    );
    assert!(seen[2].starts_with("GET /captcha/42 "), "{:?}", seen[2]);
}

#[tokio::test]
async fn death_by_captcha_tokens_use_their_own_params() {
    for (provider, ty, field, key_field) in [
        ("recaptcha", "4", "token_params", "googlekey"),
        ("turnstile", "12", "turnstile_params", "sitekey"),
    ] {
        let (base, seen) = serve(vec![
            r#"{"status":0,"captcha":9,"is_correct":1,"text":""}"#,
            r#"{"status":0,"captcha":9,"is_correct":1,"text":"TOKEN"}"#,
        ])
        .await;
        let answer = solve_with_poll(
            client(),
            &service_of("deathbycaptcha"),
            &base,
            keyed("TESTKEY"),
            &token(provider),
            soon(),
            SHORT,
        )
        .await
        .expect("solve");
        assert_eq!(answer, "TOKEN", "{provider}");
        let submitted = seen.lock().expect("seen")[0].clone();
        assert!(
            submitted.contains(&format!("name=\"type\"\r\n\r\n{ty}\r\n")),
            "{provider}: {submitted}"
        );
        assert!(
            submitted.contains(&format!("name=\"{field}\"")),
            "{provider}: {submitted}"
        );
        assert!(submitted.contains(key_field), "{provider}: {submitted}");
        assert!(submitted.contains("SITEKEY"), "{provider}: {submitted}");
    }
}

#[tokio::test]
async fn death_by_captcha_rejects_hcaptcha() {
    let error = solve_with_poll(
        client(),
        &service_of("deathbycaptcha"),
        "http://127.0.0.1:1",
        keyed("TESTKEY"),
        &token("hcaptcha"),
        soon(),
        SHORT,
    )
    .await;
    assert_eq!(error, Err(SolverError::Unsupported));
}

#[tokio::test]
async fn death_by_captcha_pending_past_the_deadline_times_out() {
    let (base, _) = serve(vec![
        r#"{"status":0,"captcha":3,"is_correct":1,"text":""}"#,
        r#"{"status":0,"captcha":3,"is_correct":1,"text":""}"#,
    ])
    .await;
    let error = solve_with_poll(
        client(),
        &service_of("deathbycaptcha"),
        &base,
        keyed("TESTKEY"),
        &image(),
        Instant::now() + Duration::from_millis(50),
        Duration::from_millis(10),
    )
    .await;
    assert_eq!(error, Err(SolverError::Timeout));
}

#[tokio::test]
async fn image_typerz_balance_reads_funds_and_maps_errors() {
    let service = service_of("imagetyperz");
    let (base, seen) = serve(vec!["12.34"]).await;
    let funds = balance(client(), &service, &base, keyed("TESTKEY"))
        .await
        .expect("balance");
    assert!((funds - 12.34).abs() < f64::EPSILON);
    let first = seen.lock().expect("seen")[0].clone();
    assert!(
        first.starts_with("POST /Forms/RequestBalanceToken.ashx "),
        "{first}"
    );
    assert!(first.contains("REQUESTBALANCE"), "{first}");

    let (base, _) = serve(vec!["ERROR: AUTHENTICATION_FAILED"]).await;
    assert_eq!(
        balance(client(), &service, &base, keyed("BAD")).await,
        Err(SolverError::InvalidKey)
    );

    let (base, _) = serve(vec!["ERROR: NOT_ENOUGH_BALANCE"]).await;
    assert_eq!(
        balance(client(), &service, &base, keyed("TESTKEY")).await,
        Err(SolverError::NoBalance)
    );
}

#[tokio::test]
async fn image_typerz_image_polls_until_ready() {
    let (base, seen) = serve(vec![
        "42|",
        r#"[{"CaptchaId":"42","Response":"","Status":"pending"}]"#,
        r#"[{"CaptchaId":"42","Response":"xyz","Status":"solved"}]"#,
    ])
    .await;
    let answer = solve_with_poll(
        client(),
        &service_of("imagetyperz"),
        &base,
        keyed("TESTKEY"),
        &image(),
        soon(),
        SHORT,
    )
    .await
    .expect("solve");
    assert_eq!(answer, "xyz");
    let seen = seen.lock().expect("seen").clone();
    assert!(
        seen[0].starts_with("POST /Forms/UploadFileAndGetTextNEWToken.ashx "),
        "{:?}",
        seen[0]
    );
    assert!(
        seen[0].contains("name=\"file\"\r\n\r\nbase64:QUJD"),
        "{:?}",
        seen[0]
    );
    assert!(
        seen[2].starts_with("POST /captchaapi/GetCaptchaResponseJson.ashx "),
        "{:?}",
        seen[2]
    );
    assert!(seen[2].contains("name=\"captchaid\""), "{:?}", seen[2]);
}

#[tokio::test]
async fn image_typerz_tokens_use_their_own_endpoints() {
    for (provider, path, submit_reply, extra) in [
        (
            "recaptcha",
            "/captchaapi/UploadRecaptchaToken.ashx",
            "7",
            "recaptchatype",
        ),
        (
            "hcaptcha",
            "/captchaapi/UploadHCaptchaUser.ashx",
            r#"[{"CaptchaId":"8"}]"#,
            "sitekey",
        ),
        (
            "turnstile",
            "/captchaapi/Uploadturnstile.ashx",
            r#"[{"CaptchaId":"9"}]"#,
            "UPLOADCAPTCHA",
        ),
    ] {
        let (base, seen) = serve(vec![
            submit_reply,
            r#"[{"CaptchaId":"1","Response":"TOKEN","Status":"solved"}]"#,
        ])
        .await;
        let answer = solve_with_poll(
            client(),
            &service_of("imagetyperz"),
            &base,
            keyed("TESTKEY"),
            &token(provider),
            soon(),
            SHORT,
        )
        .await
        .expect("solve");
        assert_eq!(answer, "TOKEN", "{provider}");
        let submitted = seen.lock().expect("seen")[0].clone();
        assert!(
            submitted.starts_with(&format!("POST {path} ")),
            "{provider}: {submitted}"
        );
        assert!(
            submitted.contains("name=\"pageurl\""),
            "{provider}: {submitted}"
        );
        assert!(submitted.contains("SITEKEY"), "{provider}: {submitted}");
        assert!(submitted.contains(extra), "{provider}: {submitted}");
    }
}

#[tokio::test]
async fn image_typerz_pending_past_the_deadline_times_out() {
    let (base, _) = serve(vec![
        "42|",
        r#"[{"CaptchaId":"42","Response":"","Status":"pending"}]"#,
    ])
    .await;
    let error = solve_with_poll(
        client(),
        &service_of("imagetyperz"),
        &base,
        keyed("TESTKEY"),
        &image(),
        Instant::now() + Duration::from_millis(50),
        Duration::from_millis(10),
    )
    .await;
    assert_eq!(error, Err(SolverError::Timeout));
}

#[tokio::test]
async fn end_captcha_balance_reads_funds_and_maps_errors() {
    let service = service_of("endcaptcha");
    let (base, seen) = serve(vec!["8.5"]).await;
    let funds = balance(client(), &service, &base, login("USER", "PASS"))
        .await
        .expect("balance");
    assert!((funds - 8.5).abs() < f64::EPSILON);
    let first = seen.lock().expect("seen")[0].clone();
    assert!(first.starts_with("POST /balance "), "{first}");
    assert!(first.contains("name=\"username\"\r\n\r\nUSER"), "{first}");

    let (base, _) = serve(vec!["ERROR:NOT AUTHENTICATED"]).await;
    assert_eq!(
        balance(client(), &service, &base, login("USER", "BAD")).await,
        Err(SolverError::InvalidKey)
    );

    let (base, _) = serve(vec!["ERROR:NOT ENOUGH BALANCE"]).await;
    assert_eq!(
        balance(client(), &service, &base, login("USER", "PASS")).await,
        Err(SolverError::NoBalance)
    );
}

#[tokio::test]
async fn end_captcha_image_polls_until_ready() {
    let (base, seen) = serve(vec![
        "UNSOLVED_YET:/poll/55",
        "UNSOLVED_YET:/poll/55",
        "abc",
    ])
    .await;
    let answer = solve_with_poll(
        client(),
        &service_of("endcaptcha"),
        &base,
        login("USER", "PASS"),
        &image(),
        soon(),
        SHORT,
    )
    .await
    .expect("solve");
    assert_eq!(answer, "abc");
    let seen = seen.lock().expect("seen").clone();
    assert!(seen[0].starts_with("POST /upload "), "{:?}", seen[0]);
    assert!(
        seen[0].contains("name=\"image\"\r\n\r\nbase64:QUJD"),
        "{:?}",
        seen[0]
    );
    assert!(seen[2].starts_with("GET /poll/55 "), "{:?}", seen[2]);
}

#[tokio::test]
async fn end_captcha_tokens_and_rejections() {
    for (provider, ty, field, key_field) in [
        ("recaptcha", "4", "token_params", "googlekey"),
        ("turnstile", "12", "turnstile_params", "sitekey"),
    ] {
        let (base, seen) = serve(vec!["UNSOLVED_YET:/poll/5", "TOKEN"]).await;
        let answer = solve_with_poll(
            client(),
            &service_of("endcaptcha"),
            &base,
            login("USER", "PASS"),
            &token(provider),
            soon(),
            SHORT,
        )
        .await
        .expect("solve");
        assert_eq!(answer, "TOKEN", "{provider}");
        let submitted = seen.lock().expect("seen")[0].clone();
        assert!(
            submitted.contains(&format!("name=\"type\"\r\n\r\n{ty}\r\n")),
            "{provider}: {submitted}"
        );
        assert!(
            submitted.contains(&format!("name=\"{field}\"")),
            "{provider}: {submitted}"
        );
        assert!(submitted.contains(key_field), "{provider}: {submitted}");
    }

    let error = solve_with_poll(
        client(),
        &service_of("endcaptcha"),
        "http://127.0.0.1:1",
        login("USER", "PASS"),
        &token("hcaptcha"),
        soon(),
        SHORT,
    )
    .await;
    assert_eq!(error, Err(SolverError::Unsupported));
}

#[tokio::test]
async fn end_captcha_pending_past_the_deadline_times_out() {
    let (base, _) = serve(vec!["UNSOLVED_YET:/poll/55"]).await;
    let error = solve_with_poll(
        client(),
        &service_of("endcaptcha"),
        &base,
        login("USER", "PASS"),
        &image(),
        Instant::now() + Duration::from_millis(50),
        Duration::from_millis(10),
    )
    .await;
    assert_eq!(error, Err(SolverError::Timeout));
}

#[test]
fn rucaptcha_uses_the_two_captcha_protocol() {
    let service = service_of("rucaptcha");
    assert_eq!(service.protocol, Protocol::TwoCaptcha);
    assert_eq!(base_url(&service, ""), "https://rucaptcha.com");
    assert_eq!(
        base_url(&service, "http://127.0.0.1:8080/"),
        "http://127.0.0.1:8080"
    );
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
    assert_eq!(SOLVER_SERVICES.len(), 8);
    assert!(service("nope").is_none());
}
