//! `EndCaptcha` HTTP API: `username` + `password` multipart forms on `/upload` and
//! `/balance`, plain-text answers polled through `/poll/{id}`.
//!
//! `EndCaptcha` has no token authentication, so the account `username` holds the login name
//! and cannot double as a base override; the default base is always used (ADR-032).
//! Its API only listens on plain HTTP (`https://api.endcaptcha.com` does not answer), so the
//! account password travels unencrypted — the service's own design, not ours.

use std::time::{Duration, Instant};

use reqwest::Client;
use serde_json::json;

use super::{SolverError, Task, TokenKind, multipart, poll_wait, transport};

pub(super) async fn balance(
    client: &Client,
    base: &str,
    login: &str,
    password: &str,
) -> Result<f64, SolverError> {
    let body = post(client, &format!("{base}/balance"), &auth(login, password)).await?;
    text(&body)?
        .trim_start_matches('$')
        .parse::<f64>()
        .map_err(|_| SolverError::Service("unexpected balance".to_owned()))
}

pub(super) async fn solve(
    client: &Client,
    base: &str,
    login: &str,
    password: &str,
    task: &Task<'_>,
    deadline: Instant,
    poll: Duration,
) -> Result<String, SolverError> {
    let upload = upload_fields(login, password, task)?;
    let body = post(client, &format!("{base}/upload"), &upload).await?;
    let body = text(&body)?;
    let Some(id) = pending(body) else {
        if body.starts_with("UNSOLVED_YET") {
            return Err(SolverError::Service("missing captcha id".to_owned()));
        }
        return Ok(body.to_owned());
    };
    let id = id.to_owned();
    loop {
        let reply = get(client, &format!("{base}/poll/{id}")).await?;
        let body = text(&reply)?;
        match pending(body) {
            Some(_) => poll_wait(deadline, poll).await?,
            None => return Ok(body.to_owned()),
        }
    }
}

fn upload_fields(
    login: &str,
    password: &str,
    task: &Task<'_>,
) -> Result<Vec<(String, String)>, SolverError> {
    let mut fields = auth(login, password);
    match task {
        Task::Image { body } => fields.push(("image".to_owned(), format!("base64:{body}"))),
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
    Ok(fields)
}

fn auth(login: &str, password: &str) -> Vec<(String, String)> {
    vec![
        ("username".to_owned(), login.to_owned()),
        ("password".to_owned(), password.to_owned()),
    ]
}

/// Every reply is the answer, `UNSOLVED_YET:/poll/<id>` or an `ERROR:...` string.
fn text(body: &str) -> Result<&str, SolverError> {
    let body = body.trim();
    if body.starts_with("ERROR:") {
        return Err(classify(body));
    }
    Ok(body)
}

fn pending(body: &str) -> Option<&str> {
    body.strip_prefix("UNSOLVED_YET:/poll/").map(str::trim)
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

async fn get(client: &Client, url: &str) -> Result<String, SolverError> {
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|err| transport(&err))?;
    response.text().await.map_err(|err| transport(&err))
}

fn classify(body: &str) -> SolverError {
    // shortcut: the service only returns `ERROR: <TEXT>`, so bad credentials and an empty
    // balance are told apart by keyword; upgrade if it ever grows machine-readable codes.
    let code = body
        .split_once("ERROR:")
        .map_or(body.trim(), |(_, rest)| rest.trim())
        .to_owned();
    let upper = code.to_ascii_uppercase();
    if upper.contains("AUTH") || upper.contains("CREDENTIALS") {
        SolverError::InvalidKey
    } else if upper.contains("BALANCE") {
        SolverError::NoBalance
    } else {
        SolverError::Service(code)
    }
}
