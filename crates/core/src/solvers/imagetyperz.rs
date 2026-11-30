//! `ImageTyperz` HTTP API: `*.ashx` endpoints, token authentication through a `token` form
//! field, and one JSON retrieve endpoint shared by image and token captchas.
//!
//! The account `password` holds the access token, so `username` stays free for a base
//! override (ADR-032).

use std::time::{Duration, Instant};

use reqwest::Client;
use serde_json::Value;

use super::{SolverError, Task, TokenKind, multipart, poll_wait, transport};

const BALANCE: &str = "/Forms/RequestBalanceToken.ashx";
const IMAGE: &str = "/Forms/UploadFileAndGetTextNEWToken.ashx";
const RECAPTCHA: &str = "/captchaapi/UploadRecaptchaToken.ashx";
const HCAPTCHA: &str = "/captchaapi/UploadHCaptchaUser.ashx";
const TURNSTILE: &str = "/captchaapi/Uploadturnstile.ashx";
const RETRIEVE: &str = "/captchaapi/GetCaptchaResponseJson.ashx";

pub(super) async fn balance(client: &Client, base: &str, key: &str) -> Result<f64, SolverError> {
    let fields = credential(key, &[("action", "REQUESTBALANCE"), ("submit", "Submit")]);
    let body = post(client, &format!("{base}{BALANCE}"), &fields).await?;
    error(&body)?;
    body.trim()
        .trim_start_matches('$')
        .parse::<f64>()
        .map_err(|_| SolverError::Service("unexpected balance".to_owned()))
}

pub(super) async fn solve(
    client: &Client,
    base: &str,
    key: &str,
    task: &Task<'_>,
    deadline: Instant,
    poll: Duration,
) -> Result<String, SolverError> {
    let (id, text) = submit(client, base, key, task).await?;
    if let Some(text) = text {
        return Ok(text);
    }
    loop {
        let fields = credential(key, &[("action", "GETTEXT"), ("captchaid", &id)]);
        let body = post(client, &format!("{base}{RETRIEVE}"), &fields).await?;
        match solution(&body)? {
            Some(text) => return Ok(text),
            None => poll_wait(deadline, poll).await?,
        }
    }
}

/// Submits the task; the answer is already there only for plain images.
async fn submit(
    client: &Client,
    base: &str,
    key: &str,
    task: &Task<'_>,
) -> Result<(String, Option<String>), SolverError> {
    match task {
        Task::Image { body } => {
            let image = format!("base64:{body}");
            let fields = credential(key, &[("action", "UPLOADCAPTCHA"), ("file", &image)]);
            let body = post(client, &format!("{base}{IMAGE}"), &fields).await?;
            image_reply(&body)
        }
        Task::Token {
            kind,
            site_key,
            page_url,
        } => {
            // Only the reCAPTCHA upload answers with a bare id; the other two answer JSON.
            // The official client sends no extra type field for hCaptcha.
            let (path, kind_field, key_field) = match kind {
                TokenKind::Recaptcha => (RECAPTCHA, Some(("recaptchatype", "0")), "googlekey"),
                TokenKind::Hcaptcha => (HCAPTCHA, None, "sitekey"),
                TokenKind::Turnstile => (TURNSTILE, None, "sitekey"),
            };
            let mut extra = vec![
                ("action", "UPLOADCAPTCHA"),
                ("pageurl", page_url),
                (key_field, site_key),
            ];
            extra.extend(kind_field);
            let fields = credential(key, &extra);
            let body = post(client, &format!("{base}{path}"), &fields).await?;
            let id = if *kind == TokenKind::Recaptcha {
                plain_id(&body)?
            } else {
                json_id(&body)?
            };
            Ok((id, None))
        }
    }
}

fn credential(key: &str, extra: &[(&str, &str)]) -> Vec<(String, String)> {
    let mut fields = vec![("token".to_owned(), key.to_owned())];
    fields.extend(
        extra
            .iter()
            .map(|(name, value)| ((*name).to_owned(), (*value).to_owned())),
    );
    fields
}

async fn post(
    client: &Client,
    url: &str,
    fields: &[(String, String)],
) -> Result<String, SolverError> {
    let (content_type, body) = multipart(fields);
    let response = client
        .post(url)
        .header(reqwest::header::CONTENT_TYPE, content_type)
        .body(body)
        .send()
        .await
        .map_err(|err| transport(&err))?;
    response.text().await.map_err(|err| transport(&err))
}

/// Image upload replies `"<id>|<answer>"`; `"ERROR: NOT_DECODED|<id>"` only means the
/// worker is still busy, so that id is polled like any other pending captcha.
fn image_reply(body: &str) -> Result<(String, Option<String>), SolverError> {
    let Some((first, second)) = body.split_once('|') else {
        return Err(classify(body));
    };
    if first.trim_start().starts_with("ERROR:") {
        let id = second.trim();
        if id.is_empty() {
            return Err(classify(body));
        }
        return Ok((id.to_owned(), None));
    }
    let id = first.trim();
    if id.is_empty() {
        return Err(SolverError::Service("missing captcha id".to_owned()));
    }
    let answer = second.trim();
    Ok((
        id.to_owned(),
        (!answer.is_empty()).then(|| answer.to_owned()),
    ))
}

fn plain_id(body: &str) -> Result<String, SolverError> {
    error(body)?;
    let id = body.split_once('|').map_or(body, |(first, _)| first).trim();
    if id.is_empty() {
        return Err(SolverError::Service("missing captcha id".to_owned()));
    }
    Ok(id.to_owned())
}

fn json_id(body: &str) -> Result<String, SolverError> {
    error(body)?;
    let value = parse(body)?;
    let id = value
        .get(0)
        .and_then(|entry| entry.get("CaptchaId"))
        .and_then(|id| match id {
            Value::String(text) => Some(text.clone()),
            Value::Number(number) => Some(number.to_string()),
            _ => None,
        });
    id.filter(|id| !id.is_empty())
        .ok_or_else(|| SolverError::Service("missing captcha id".to_owned()))
}

/// Retrieve reply: a one-element JSON array carrying `Status` and `Response`.
fn solution(body: &str) -> Result<Option<String>, SolverError> {
    error(body)?;
    let value = parse(body)?;
    let Some(entry) = value.get(0) else {
        return Ok(None);
    };
    let status = entry.get("Status").and_then(Value::as_str).unwrap_or("");
    let text = entry.get("Response").and_then(Value::as_str).unwrap_or("");
    if status.eq_ignore_ascii_case("pending") {
        return Ok(None);
    }
    if status.eq_ignore_ascii_case("error") || text.starts_with("ERROR") {
        return Err(classify(text));
    }
    Ok((!text.is_empty()).then(|| text.to_owned()))
}

fn parse(body: &str) -> Result<Value, SolverError> {
    serde_json::from_str(body).map_err(|_| SolverError::Service("unexpected reply".to_owned()))
}

fn error(body: &str) -> Result<(), SolverError> {
    if body.contains("ERROR:") {
        return Err(classify(body));
    }
    Ok(())
}

/// Everything `ImageTyperz` reports is `ERROR: <CODE>` text.
fn classify(body: &str) -> SolverError {
    // shortcut: codes are matched by keyword, so a new wording falls back to a generic
    // service error instead of the precise kind.
    let code = body
        .split_once("ERROR:")
        .map_or(body.trim(), |(_, rest)| rest.trim())
        .to_owned();
    let upper = code.to_ascii_uppercase();
    if upper.contains("AUTH") || upper.contains("TOKEN") || upper.contains("LOGIN") {
        SolverError::InvalidKey
    } else if upper.contains("BALANCE") || upper.contains("CREDIT") {
        SolverError::NoBalance
    } else {
        SolverError::Service(code)
    }
}
