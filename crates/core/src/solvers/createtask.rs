//! `createTask` / `getTaskResult` / `getBalance` JSON API shared by anti-captcha,
//! `CapMonster` and `CapSolver`; only the task type names and the answer field differ.

use std::time::{Duration, Instant};

use reqwest::Client;
use serde_json::{Value, json};

use super::{SolverError, Task, TokenKind, poll_wait, transport};

/// Task type names a service expects.
struct Names {
    image: &'static str,
    recaptcha: &'static str,
    hcaptcha: &'static str,
    turnstile: &'static str,
}

fn names(service: &str) -> Option<Names> {
    let names = match service {
        "anti-captcha" => Names {
            image: "ImageToTextTask",
            recaptcha: "RecaptchaV2TaskProxyless",
            hcaptcha: "HCaptchaTaskProxyless",
            turnstile: "TurnstileTaskProxyless",
        },
        "capmonster" => Names {
            image: "ImageToTextTask",
            recaptcha: "RecaptchaV2TaskProxyless",
            hcaptcha: "HCaptchaTask",
            turnstile: "TurnstileTask",
        },
        "capsolver" => Names {
            image: "ImageToTextTask",
            recaptcha: "ReCaptchaV2TaskProxyLess",
            hcaptcha: "HCaptchaTaskProxyLess",
            turnstile: "AntiTurnstileTaskProxyLess",
        },
        _ => return None,
    };
    Some(names)
}

pub(super) async fn balance(client: &Client, base: &str, key: &str) -> Result<f64, SolverError> {
    let value = call(client, base, "getBalance", &json!({ "clientKey": key })).await?;
    value
        .get("balance")
        .and_then(Value::as_f64)
        .ok_or_else(|| SolverError::Service("unexpected balance".to_owned()))
}

pub(super) async fn solve(
    client: &Client,
    service: &str,
    base: &str,
    key: &str,
    task: Task<'_>,
    deadline: Instant,
    poll: Duration,
) -> Result<String, SolverError> {
    let names = names(service).ok_or_else(|| SolverError::Service("unknown service".to_owned()))?;
    let (task, answer) = task_body(&names, &task);
    let created = call(
        client,
        base,
        "createTask",
        &json!({ "clientKey": key, "task": task }),
    )
    .await?;
    let task_id = created
        .get("taskId")
        .filter(|id| !id.is_null())
        .cloned()
        .ok_or_else(|| SolverError::Service("missing task id".to_owned()))?;
    loop {
        let body = json!({ "clientKey": key, "taskId": task_id });
        let value = call(client, base, "getTaskResult", &body).await?;
        match value.get("status").and_then(Value::as_str) {
            Some("ready") => {
                return value
                    .get("solution")
                    .and_then(|solution| solution.get(answer))
                    .and_then(Value::as_str)
                    .map(str::to_owned)
                    .ok_or_else(|| SolverError::Service("missing answer".to_owned()));
            }
            Some("processing") | None => poll_wait(deadline, poll).await?,
            Some(status) => return Err(SolverError::Service(status.to_owned())),
        }
    }
}

fn task_body(names: &Names, task: &Task<'_>) -> (Value, &'static str) {
    match task {
        Task::Image { body } => (json!({ "type": names.image, "body": body }), "text"),
        Task::Token {
            kind,
            site_key,
            page_url,
        } => {
            let (kind, answer) = match kind {
                TokenKind::Recaptcha => (names.recaptcha, "gRecaptchaResponse"),
                TokenKind::Hcaptcha => (names.hcaptcha, "gRecaptchaResponse"),
                TokenKind::Turnstile => (names.turnstile, "token"),
            };
            (
                json!({ "type": kind, "websiteURL": page_url, "websiteKey": site_key }),
                answer,
            )
        }
    }
}

async fn call(
    client: &Client,
    base: &str,
    method: &str,
    body: &Value,
) -> Result<Value, SolverError> {
    let response = client
        .post(format!("{base}/{method}"))
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .body(body.to_string())
        .send()
        .await
        .map_err(|err| transport(&err))?;
    let text = response.text().await.map_err(|err| transport(&err))?;
    let value: Value = serde_json::from_str(&text)
        .map_err(|_| SolverError::Service("unexpected reply".to_owned()))?;
    if value.get("errorId").and_then(Value::as_i64) == Some(0) {
        return Ok(value);
    }
    Err(classify(
        value
            .get("errorCode")
            .and_then(Value::as_str)
            .unwrap_or_default(),
    ))
}

/// All three services use the same `errorCode` vocabulary.
fn classify(error: &str) -> SolverError {
    if error.contains("KEY") {
        SolverError::InvalidKey
    } else if error.contains("BALANCE") {
        SolverError::NoBalance
    } else if error.is_empty() {
        SolverError::Service("unexpected reply".to_owned())
    } else {
        SolverError::Service(error.to_owned())
    }
}
