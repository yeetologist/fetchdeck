use std::collections::BTreeMap;
use std::fmt;
use std::fs::OpenOptions;
use std::io::Write;
use std::path::Path;
use std::time::Duration;

use fetchdeck_plugin_rt::{HostConfig, OnlineState, PluginError, PluginKind, QuickJsHost};
use url::Url;

const CALL_TIMEOUT: Duration = Duration::from_secs(60);
const RANGE_BYTES: usize = 65_536;
const CHALLENGE_MARKERS: &[&str] = &[
    "cf-chl",
    "Just a moment",
    "ddos-guard",
    "DDoS-Guard",
    "challenge-platform",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Verdict {
    Pass,
    Fail,
    Blocked,
    Unsupported,
}

impl fmt::Display for Verdict {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Pass => f.write_str("pass"),
            Self::Fail => f.write_str("fail"),
            Self::Blocked => f.write_str("blocked"),
            Self::Unsupported => f.write_str("unsupported"),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum StepOutcome {
    Pass,
    Unsupported,
    PluginError(String),
    RangeResponse {
        status: u16,
        body: String,
        bytes: usize,
    },
    Failed(String),
}

fn is_challenge_response(status: u16, body: &str) -> bool {
    matches!(status, 403 | 503) && CHALLENGE_MARKERS.iter().any(|m| body.contains(m))
}

fn classify(outcome: &StepOutcome) -> Verdict {
    match outcome {
        StepOutcome::Pass => Verdict::Pass,
        StepOutcome::Unsupported => Verdict::Unsupported,
        StepOutcome::PluginError(msg) => {
            if msg.contains("blocked by bot protection") {
                Verdict::Blocked
            } else {
                Verdict::Fail
            }
        }
        StepOutcome::RangeResponse {
            status,
            body,
            bytes,
        } => {
            if matches!(status, 200 | 206) && *bytes > 0 {
                Verdict::Pass
            } else if is_challenge_response(*status, body) {
                Verdict::Blocked
            } else {
                Verdict::Fail
            }
        }
        StepOutcome::Failed(_) => Verdict::Fail,
    }
}

fn parse_links(raw: &str) -> Vec<String> {
    raw.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .map(ToOwned::to_owned)
        .collect()
}

fn load_live_links() -> Vec<String> {
    if let Ok(env_links) = std::env::var("LIVE_TEST_LINKS") {
        return parse_links(&env_links);
    }
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../plugins/live-links.txt");
    match std::fs::read_to_string(path) {
        Ok(contents) => parse_links(&contents),
        Err(_) => Vec::new(),
    }
}

fn host_label(raw_url: &str) -> String {
    Url::parse(raw_url)
        .ok()
        .and_then(|u| u.host_str().map(ToOwned::to_owned))
        .unwrap_or_else(|| "invalid".to_owned())
}

fn short_reason(outcome: &StepOutcome) -> String {
    match outcome {
        StepOutcome::Pass => "ok".to_owned(),
        StepOutcome::Unsupported => "no matching plugin".to_owned(),
        StepOutcome::PluginError(msg) if msg.contains("blocked by bot protection") => {
            "bot protection".to_owned()
        }
        StepOutcome::PluginError(msg) => redact(msg),
        StepOutcome::RangeResponse {
            status,
            body,
            bytes,
        } => {
            if is_challenge_response(*status, body) {
                format!("HTTP {status} bot challenge")
            } else {
                format!("HTTP {status}, {bytes} bytes")
            }
        }
        StepOutcome::Failed(reason) => reason.clone(),
    }
}

async fn range_probe(
    client: &reqwest::Client,
    url: &str,
    headers: &BTreeMap<String, String>,
) -> StepOutcome {
    let mut req = client.get(url).header("Range", "bytes=0-65535");
    for (k, v) in headers {
        req = req.header(k, v);
    }
    let Ok(sent) = tokio::time::timeout(CALL_TIMEOUT, req.send()).await else {
        return StepOutcome::Failed("range request timed out".to_owned());
    };
    let Ok(mut resp) = sent else {
        return StepOutcome::Failed("range request failed".to_owned());
    };
    let status = resp.status().as_u16();
    let mut buf = Vec::new();
    while buf.len() < RANGE_BYTES {
        match tokio::time::timeout(CALL_TIMEOUT, resp.chunk()).await {
            Ok(Ok(Some(chunk))) => {
                let take = (RANGE_BYTES - buf.len()).min(chunk.len());
                buf.extend_from_slice(&chunk[..take]);
            }
            Ok(Ok(None)) => break,
            Ok(Err(_)) => return StepOutcome::Failed("range body read failed".to_owned()),
            Err(_) => return StepOutcome::Failed("range body timed out".to_owned()),
        }
    }
    let body = String::from_utf8_lossy(&buf).into_owned();
    StepOutcome::RangeResponse {
        status,
        body,
        bytes: buf.len(),
    }
}

async fn run_one_link(host: &QuickJsHost, client: &reqwest::Client, link: &str) -> StepOutcome {
    let mut target = link.to_owned();
    if host.find(&target, PluginKind::Decrypter).await.is_some() {
        let Ok(res) = tokio::time::timeout(CALL_TIMEOUT, host.decrypt_links(&target)).await else {
            return StepOutcome::Failed("decrypt timed out".to_owned());
        };
        match res {
            Ok(decrypted) => match decrypted.links.into_iter().next() {
                Some(first) => target = first.url,
                None => return StepOutcome::Failed("decrypter returned no links".to_owned()),
            },
            Err(err) => return StepOutcome::PluginError(err.to_string()),
        }
    }
    if host.find(&target, PluginKind::Hoster).await.is_none() {
        return StepOutcome::Unsupported;
    }
    let Ok(checked) = tokio::time::timeout(CALL_TIMEOUT, host.check_online(&target)).await else {
        return StepOutcome::Failed("check_online timed out".to_owned());
    };
    match checked {
        Ok(res) if res.state == OnlineState::Offline => {
            return StepOutcome::Failed("reported offline".to_owned());
        }
        Ok(_) => {}
        Err(PluginError::NoPlugin(_)) => return StepOutcome::Unsupported,
        Err(err) => return StepOutcome::PluginError(err.to_string()),
    }
    let Ok(resolved) = tokio::time::timeout(CALL_TIMEOUT, host.resolve_download(&target)).await
    else {
        return StepOutcome::Failed("resolve timed out".to_owned());
    };
    match resolved {
        Ok(dl) => range_probe(client, &dl.url, &dl.headers).await,
        Err(PluginError::NoPlugin(_)) => StepOutcome::Unsupported,
        Err(err) => StepOutcome::PluginError(err.to_string()),
    }
}

fn write_step_summary(rows: &[(usize, String, Verdict, String)]) {
    let Ok(path) = std::env::var("GITHUB_STEP_SUMMARY") else {
        return;
    };
    if path.trim().is_empty() {
        return;
    }
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(file, "| # | Host | Verdict | Reason |");
        let _ = writeln!(file, "| --- | --- | --- | --- |");
        for (idx, host, verdict, reason) in rows {
            let _ = writeln!(file, "| #{idx} | {host} | {verdict} | {reason} |");
        }
    }
}

#[tokio::test]
#[ignore = "hits live external hosts; run with --ignored"]
async fn live_links() {
    let links = load_live_links();
    if links.is_empty() {
        println!("no links");
        return;
    }
    let dist = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../plugins/dist");
    let host = QuickJsHost::new(&dist, HostConfig::default()).await;
    let client = reqwest::Client::builder()
        .timeout(CALL_TIMEOUT)
        .build()
        .expect("reqwest client");

    let mut rows = Vec::with_capacity(links.len());
    let mut failures = 0usize;
    for (idx, link) in links.iter().enumerate() {
        let index = idx + 1;
        let host_name = host_label(link);
        let outcome = run_one_link(&host, &client, link).await;
        let verdict = classify(&outcome);
        let reason = short_reason(&outcome);
        println!("#{index} {host_name} {verdict} {reason}");
        if verdict == Verdict::Fail {
            failures += 1;
        }
        rows.push((index, host_name, verdict, reason));
    }
    write_step_summary(&rows);
    assert_eq!(failures, 0, "{failures} live link(s) failed");
}

#[test]
fn classify_pass_fail_blocked_and_unsupported() {
    assert_eq!(classify(&StepOutcome::Pass), Verdict::Pass);
    assert_eq!(
        classify(&StepOutcome::RangeResponse {
            status: 206,
            body: "bytes".to_owned(),
            bytes: 5,
        }),
        Verdict::Pass
    );
    assert_eq!(
        classify(&StepOutcome::RangeResponse {
            status: 200,
            body: String::new(),
            bytes: 0,
        }),
        Verdict::Fail
    );
    assert_eq!(
        classify(&StepOutcome::Failed("timeout".to_owned())),
        Verdict::Fail
    );
    assert_eq!(
        classify(&StepOutcome::PluginError("unexpected error".to_owned())),
        Verdict::Fail
    );
    assert_eq!(
        classify(&StepOutcome::PluginError(
            "plugin execution failed: Error: blocked by bot protection: cf".to_owned()
        )),
        Verdict::Blocked
    );
    assert_eq!(
        classify(&StepOutcome::RangeResponse {
            status: 403,
            body: "<html><title>Just a moment...</title><script src=\"/cf-chl\"></script></html>"
                .to_owned(),
            bytes: 80,
        }),
        Verdict::Blocked
    );
    assert_eq!(
        classify(&StepOutcome::RangeResponse {
            status: 503,
            body: "DDoS-Guard check".to_owned(),
            bytes: 16,
        }),
        Verdict::Blocked
    );
    assert_eq!(classify(&StepOutcome::Unsupported), Verdict::Unsupported);
}

/// Error text for the report, with URLs removed (logs are public) and length capped.
fn redact(message: &str) -> String {
    let re = regex::Regex::new(r"https?://\S+").expect("static regex");
    let clean = re.replace_all(message, "<url>");
    clean.chars().take(160).collect()
}

#[test]
fn redact_strips_urls() {
    assert_eq!(
        redact("plugin execution failed: GET https://host.example/a?b=c failed"),
        "plugin execution failed: GET <url> failed"
    );
}
