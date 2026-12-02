mod createtask;
mod deathbycaptcha;
mod endcaptcha;
mod imagetyperz;
#[cfg(test)]
mod tests;
mod twocaptcha;

use std::sync::OnceLock;
use std::time::{Duration, Instant};

use fetchdeck_plugin_rt::CaptchaChallenge;
use thiserror::Error;

pub const SOLVER_SERVICES: &[&str] = &[
    "2captcha",
    "anti-captcha",
    "capmonster",
    "capsolver",
    "rucaptcha",
    "deathbycaptcha",
    "imagetyperz",
    "endcaptcha",
];

pub const POLL: Duration = Duration::from_secs(5);

const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum SolverError {
    #[error("invalid API key")]
    InvalidKey,
    #[error("no balance")]
    NoBalance,
    #[error("challenge type not supported by this service")]
    Unsupported,
    #[error("solver timed out")]
    Timeout,
    #[error("solver error: {0}")]
    Service(String),
}

impl SolverError {
    #[must_use]
    pub const fn kind(&self) -> &'static str {
        match self {
            Self::InvalidKey => "invalid key",
            Self::NoBalance => "no balance",
            Self::Unsupported => "unsupported",
            Self::Timeout => "timeout",
            Self::Service(_) => "service error",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Protocol {
    TwoCaptcha,
    CreateTask,
    DeathByCaptcha,
    ImageTyperz,
    EndCaptcha,
}

#[derive(Debug, Clone, Copy)]
pub struct Service {
    pub id: &'static str,
    pub protocol: Protocol,
    pub default_base: &'static str,
}

const SERVICES: [Service; 8] = [
    Service {
        id: "2captcha",
        protocol: Protocol::TwoCaptcha,
        default_base: "https://2captcha.com",
    },
    Service {
        id: "anti-captcha",
        protocol: Protocol::CreateTask,
        default_base: "https://api.anti-captcha.com",
    },
    Service {
        id: "capmonster",
        protocol: Protocol::CreateTask,
        default_base: "https://api.capmonster.cloud",
    },
    Service {
        id: "capsolver",
        protocol: Protocol::CreateTask,
        default_base: "https://api.capsolver.com",
    },
    Service {
        id: "rucaptcha",
        protocol: Protocol::TwoCaptcha,
        default_base: "https://rucaptcha.com",
    },
    Service {
        id: "deathbycaptcha",
        protocol: Protocol::DeathByCaptcha,
        default_base: "https://api.dbcapi.me/api",
    },
    Service {
        id: "imagetyperz",
        protocol: Protocol::ImageTyperz,
        default_base: "https://captchatypers.com",
    },
    Service {
        id: "endcaptcha",
        protocol: Protocol::EndCaptcha,
        default_base: "http://api.endcaptcha.com",
    },
];

#[must_use]
pub fn service(id: &str) -> Option<Service> {
    SERVICES.iter().copied().find(|service| service.id == id)
}

#[must_use]
pub fn base_url(service: &Service, override_url: &str) -> String {
    let trimmed = override_url.trim().trim_end_matches('/');
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_owned()
    } else {
        service.default_base.to_owned()
    }
}

#[must_use]
pub fn client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .timeout(REQUEST_TIMEOUT)
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    })
}

#[derive(Debug, Clone, Copy)]
pub struct Credentials<'a> {
    pub username: &'a str,
    pub password: &'a str,
}

pub async fn balance(
    client: &reqwest::Client,
    service: &Service,
    base: &str,
    creds: Credentials<'_>,
) -> Result<f64, SolverError> {
    match service.protocol {
        Protocol::TwoCaptcha => twocaptcha::balance(client, base, creds.password).await,
        Protocol::CreateTask => createtask::balance(client, base, creds.password).await,
        Protocol::DeathByCaptcha => deathbycaptcha::balance(client, base, creds.password).await,
        Protocol::ImageTyperz => imagetyperz::balance(client, base, creds.password).await,
        Protocol::EndCaptcha => {
            endcaptcha::balance(client, base, creds.username, creds.password).await
        }
    }
}

pub async fn solve(
    client: &reqwest::Client,
    service: &Service,
    base: &str,
    creds: Credentials<'_>,
    challenge: &CaptchaChallenge,
    deadline: Instant,
) -> Result<String, SolverError> {
    solve_with_poll(client, service, base, creds, challenge, deadline, POLL).await
}

pub(crate) async fn solve_with_poll(
    client: &reqwest::Client,
    service: &Service,
    base: &str,
    creds: Credentials<'_>,
    challenge: &CaptchaChallenge,
    deadline: Instant,
    poll: Duration,
) -> Result<String, SolverError> {
    let task = task(challenge)?;
    match service.protocol {
        Protocol::TwoCaptcha => {
            twocaptcha::solve(client, base, creds.password, task, deadline, poll).await
        }
        Protocol::CreateTask => {
            createtask::solve(
                client,
                service.id,
                base,
                creds.password,
                task,
                deadline,
                poll,
            )
            .await
        }
        Protocol::DeathByCaptcha => {
            deathbycaptcha::solve(client, base, creds.password, &task, deadline, poll).await
        }
        Protocol::ImageTyperz => {
            imagetyperz::solve(client, base, creds.password, &task, deadline, poll).await
        }
        Protocol::EndCaptcha => {
            endcaptcha::solve(
                client,
                base,
                creds.username,
                creds.password,
                &task,
                deadline,
                poll,
            )
            .await
        }
    }
}

enum Task<'a> {
    Image {
        body: &'a str,
    },
    Token {
        kind: TokenKind,
        site_key: &'a str,
        page_url: &'a str,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TokenKind {
    Recaptcha,
    Hcaptcha,
    Turnstile,
}

fn task(challenge: &CaptchaChallenge) -> Result<Task<'_>, SolverError> {
    match challenge {
        CaptchaChallenge::Image { data_base64, .. } => Ok(Task::Image { body: data_base64 }),
        CaptchaChallenge::Token {
            provider,
            site_key,
            page_url,
        } => {
            let kind = match provider.to_ascii_lowercase().as_str() {
                "recaptcha" => TokenKind::Recaptcha,
                "hcaptcha" => TokenKind::Hcaptcha,
                "turnstile" => TokenKind::Turnstile,
                _ => return Err(SolverError::Unsupported),
            };
            Ok(Task::Token {
                kind,
                site_key,
                page_url,
            })
        }
    }
}

fn transport(err: &reqwest::Error) -> SolverError {
    SolverError::Service(
        if err.is_timeout() {
            "request timed out"
        } else {
            "request failed"
        }
        .to_owned(),
    )
}

async fn poll_wait(deadline: Instant, poll: Duration) -> Result<(), SolverError> {
    let remaining = deadline.saturating_duration_since(Instant::now());
    if remaining.is_zero() {
        return Err(SolverError::Timeout);
    }
    tokio::time::sleep(poll.min(remaining)).await;
    if Instant::now() >= deadline {
        return Err(SolverError::Timeout);
    }
    Ok(())
}

fn multipart(fields: &[(String, String)]) -> (String, String) {
    const BOUNDARY: &str = "fetchdeck-solver-boundary";
    let mut body = String::new();
    for (name, value) in fields {
        body.push_str("--");
        body.push_str(BOUNDARY);
        body.push_str("\r\nContent-Disposition: form-data; name=\"");
        body.push_str(name);
        body.push_str("\"\r\n\r\n");
        body.push_str(value);
        body.push_str("\r\n");
    }
    body.push_str("--");
    body.push_str(BOUNDARY);
    body.push_str("--\r\n");
    (format!("multipart/form-data; boundary={BOUNDARY}"), body)
}
