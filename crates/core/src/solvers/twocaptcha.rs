//! 2captcha API v1: `in.php` to submit a task, `res.php` to poll it and to read the balance.

use std::time::{Duration, Instant};

use reqwest::Client;
use serde_json::Value;

use super::{SolverError, Task, TokenKind, poll_wait, transport};

const KEY: &str = "key";
const JSON: &str = "1";

/// `res.php` answer, or the task is still in the worker queue.
enum Reply {
    Ready(String),
    Pending,
}

pub(super) async fn balance(client: &Client, base: &str, key: &str) -> Result<f64, SolverError> {
    let params = [(KEY, key), ("action", "getbalance"), ("json", JSON)];
    match get(client, base, &params).await? {
        Reply::Ready(text) => text
            .parse::<f64>()
            .map_err(|_| SolverError::Service("unexpected balance".to_owned())),
        Reply::Pending => Err(SolverError::Service("unexpected balance".to_owned())),
    }
}

pub(super) async fn solve(
    client: &Client,
    base: &str,
    key: &str,
    task: Task<'_>,
    deadline: Instant,
    poll: Duration,
) -> Result<String, SolverError> {
    let id = create(client, base, key, &task).await?;
    loop {
        let params = [
            (KEY, key),
            ("action", "get"),
            ("id", id.as_str()),
            ("json", JSON),
        ];
        match get(client, base, &params).await? {
            Reply::Ready(answer) => return Ok(answer),
            Reply::Pending => poll_wait(deadline, poll).await?,
        }
    }
}

/// Submits the task and returns the service-side task id.
async fn create(
    client: &Client,
    base: &str,
    key: &str,
    task: &Task<'_>,
) -> Result<String, SolverError> {
    let mut form = vec![(KEY, key), ("json", JSON)];
    match task {
        Task::Image { body } => {
            form.push(("method", "base64"));
            form.push(("body", body));
        }
        Task::Token {
            kind,
            site_key,
            page_url,
        } => {
            // reCAPTCHA v1 names the site key parameter `googlekey`, the others `sitekey`.
            let (method, key_param) = match kind {
                TokenKind::Recaptcha => ("userrecaptcha", "googlekey"),
                TokenKind::Hcaptcha => ("hcaptcha", "sitekey"),
                TokenKind::Turnstile => ("turnstile", "sitekey"),
            };
            form.push(("method", method));
            form.push((key_param, site_key));
            form.push(("pageurl", page_url));
        }
    }
    let response = client
        .post(format!("{base}/in.php"))
        .form(&form)
        .send()
        .await
        .map_err(|err| transport(&err))?;
    let body = response.text().await.map_err(|err| transport(&err))?;
    match reply(&body)? {
        Reply::Ready(id) => Ok(id),
        Reply::Pending => Err(SolverError::Service("unexpected reply".to_owned())),
    }
}

async fn get(client: &Client, base: &str, params: &[(&str, &str)]) -> Result<Reply, SolverError> {
    let response = client
        .get(format!("{base}/res.php"))
        .query(params)
        .send()
        .await
        .map_err(|err| transport(&err))?;
    let body = response.text().await.map_err(|err| transport(&err))?;
    reply(&body)
}

fn reply(body: &str) -> Result<Reply, SolverError> {
    let value: Value = serde_json::from_str(body)
        .map_err(|_| SolverError::Service("unexpected reply".to_owned()))?;
    let request = value
        .get("request")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if value.get("status").and_then(Value::as_i64) == Some(1) {
        return Ok(Reply::Ready(request.to_owned()));
    }
    if request == "CAPCHA_NOT_READY" {
        return Ok(Reply::Pending);
    }
    Err(classify(request))
}

/// The legacy API reports every failure as a string code.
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
