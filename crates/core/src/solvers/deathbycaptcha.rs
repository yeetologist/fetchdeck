//! Death By Captcha HTTP API: multipart `/captcha` upload, `/captcha/{id}` poll and the
//! account endpoint for the balance. Token authentication sends `authtoken`.
//!
//! The account `password` holds the auth token, so `username` stays free for a base
//! override (ADR-032).

use std::time::{Duration, Instant};

use reqwest::{Client, StatusCode};
use serde_json::{Value, json};

use super::{SolverError, Task, TokenKind, multipart, poll_wait, transport};

const JSON: &str = "application/json";

pub(super) async fn balance(client: &Client, base: &str, key: &str) -> Result<f64, SolverError> {
    // A form body keeps the token out of the URL (and out of proxy and server logs).
    let response = client
        .post(base)
        .form(&[("authtoken", key)])
        .header(reqwest::header::ACCEPT, JSON)
        .send()
        .await
        .map_err(|err| transport(&err))?;
    let value = json_reply(response).await?;
    if value.get("is_banned").and_then(Value::as_bool) == Some(true) {
        return Err(SolverError::InvalidKey);
    }
    value
        .get("balance")
        .and_then(Value::as_f64)
        .ok_or_else(|| SolverError::Service("unexpected balance".to_owned()))
}

pub(super) async fn solve(
    client: &Client,
    base: &str,
    key: &str,
    task: &Task<'_>,
    deadline: Instant,
    poll: Duration,
) -> Result<String, SolverError> {
    let created = upload(client, base, key, task).await?;
    if let Some(text) = created.text {
        return Ok(text);
    }
    loop {
        let response = client
            .get(format!("{base}/captcha/{}", created.id))
            .header(reqwest::header::ACCEPT, JSON)
            .send()
            .await
            .map_err(|err| transport(&err))?;
        let reply = reply(&json_reply(response).await?)?;
        match reply.text {
            Some(text) => return Ok(text),
            None => poll_wait(deadline, poll).await?,
        }
    }
}

/// One `/captcha` reply: the id, and the answer once a worker filled the `text` field.
struct Reply {
    id: String,
    text: Option<String>,
}

async fn upload(
    client: &Client,
    base: &str,
    key: &str,
    task: &Task<'_>,
) -> Result<Reply, SolverError> {
    let mut fields = vec![("authtoken".to_owned(), key.to_owned())];
    match task {
        Task::Image { body } => fields.push(("captchafile".to_owned(), format!("base64:{body}"))),
        Task::Token {
            kind,
            site_key,
            page_url,
        } => {
            let (ty, field, params) = match kind {
                TokenKind::Recaptcha => (
                    "4",
                    "token_params",
                    json!({ "googlekey": site_key, "pageurl": page_url }),
                ),
                TokenKind::Turnstile => (
                    "12",
                    "turnstile_params",
                    json!({ "sitekey": site_key, "pageurl": page_url }),
                ),
                TokenKind::Hcaptcha => return Err(SolverError::Unsupported),
            };
            fields.push(("type".to_owned(), ty.to_owned()));
            fields.push((field.to_owned(), params.to_string()));
        }
    }
    let (content_type, body) = multipart(&fields);
    let response = client
        .post(format!("{base}/captcha"))
        .header(reqwest::header::CONTENT_TYPE, content_type)
        .header(reqwest::header::ACCEPT, JSON)
        .body(body)
        .send()
        .await
        .map_err(|err| transport(&err))?;
    reply(&json_reply(response).await?)
}

fn reply(value: &Value) -> Result<Reply, SolverError> {
    if value
        .get("status")
        .and_then(Value::as_i64)
        .is_some_and(|status| status != 0)
    {
        let error = value
            .get("error")
            .and_then(Value::as_str)
            .unwrap_or("captcha rejected");
        return Err(SolverError::Service(error.to_owned()));
    }
    let id = value
        .get("captcha")
        .and_then(Value::as_i64)
        .filter(|id| *id != 0)
        .ok_or_else(|| SolverError::Service("missing captcha id".to_owned()))?;
    let text = value
        .get("text")
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
        .map(str::to_owned);
    Ok(Reply {
        id: id.to_string(),
        text,
    })
}

async fn json_reply(response: reqwest::Response) -> Result<Value, SolverError> {
    let status = response.status();
    let body = response.text().await.map_err(|err| transport(&err))?;
    if !status.is_success() {
        return Err(classify_status(status, &body));
    }
    serde_json::from_str(&body).map_err(|_| SolverError::Service("unexpected reply".to_owned()))
}

/// HTTP 403 means rejected credentials *or* an empty balance; the error text is the only
/// hint, and an unlabelled 403 counts as a bad key.
fn classify_status(status: StatusCode, body: &str) -> SolverError {
    if status == StatusCode::FORBIDDEN {
        // shortcut: an empty balance is recognised only by the word in the 403 body, so an
        // unlabelled refusal shows up as an invalid key; upgrade once a real error code ships.
        let lower = body.to_ascii_lowercase();
        if ["balance", "credit", "fund"]
            .iter()
            .any(|word| lower.contains(word))
        {
            SolverError::NoBalance
        } else {
            SolverError::InvalidKey
        }
    } else {
        SolverError::Service(format!("http status {}", status.as_u16()))
    }
}
