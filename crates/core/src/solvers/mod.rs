//! Paid CAPTCHA solver services, configured as accounts: `password` is the API key and
//! `username` may override the API base URL (ADR-032).

mod createtask;
#[cfg(test)]
mod tests;
mod twocaptcha;

use std::sync::OnceLock;
use std::time::{Duration, Instant};

use fetchdeck_plugin_rt::CaptchaChallenge;
use thiserror::Error;

/// Solver services the account manager offers; the broker tries them in insertion order.
pub const SOLVER_SERVICES: &[&str] = &["2captcha", "anti-captcha", "capmonster", "capsolver"];

/// Delay between result polls.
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
    /// Short label for logs; never contains the API key.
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

/// Wire format a service speaks.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Protocol {
    /// `in.php` / `res.php` with `json=1`.
    TwoCaptcha,
    /// JSON `/createTask`, `/getTaskResult`, `/getBalance` with `clientKey`.
    CreateTask,
}

#[derive(Debug, Clone, Copy)]
pub struct Service {
    pub id: &'static str,
    pub protocol: Protocol,
    pub default_base: &'static str,
}

const SERVICES: [Service; 4] = [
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
];

/// Looks up a solver service by its account hoster id.
#[must_use]
pub fn service(id: &str) -> Option<Service> {
    SERVICES.iter().copied().find(|service| service.id == id)
}

/// Account `username` is an optional API base override; anything that is not an http(s)
/// URL (empty included) means the service default.
#[must_use]
pub fn base_url(service: &Service, override_url: &str) -> String {
    let trimmed = override_url.trim().trim_end_matches('/');
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_owned()
    } else {
        service.default_base.to_owned()
    }
}

/// Shared HTTP client: a request timeout bounds every call.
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

/// Reads the account balance; also the account's login check, as it proves key and funds.
pub async fn balance(
    client: &reqwest::Client,
    service: &Service,
    base: &str,
    key: &str,
) -> Result<f64, SolverError> {
    match service.protocol {
        Protocol::TwoCaptcha => twocaptcha::balance(client, base, key).await,
        Protocol::CreateTask => createtask::balance(client, base, key).await,
    }
}

/// Solves `challenge` before `deadline`, polling every [`POLL`].
pub async fn solve(
    client: &reqwest::Client,
    service: &Service,
    base: &str,
    key: &str,
    challenge: &CaptchaChallenge,
    deadline: Instant,
) -> Result<String, SolverError> {
    solve_with_poll(client, service, base, key, challenge, deadline, POLL).await
}

/// [`solve`] with an explicit poll interval; tests use a short one.
pub(crate) async fn solve_with_poll(
    client: &reqwest::Client,
    service: &Service,
    base: &str,
    key: &str,
    challenge: &CaptchaChallenge,
    deadline: Instant,
    poll: Duration,
) -> Result<String, SolverError> {
    let task = task(challenge)?;
    match service.protocol {
        Protocol::TwoCaptcha => twocaptcha::solve(client, base, key, task, deadline, poll).await,
        Protocol::CreateTask => {
            createtask::solve(client, service.id, base, key, task, deadline, poll).await
        }
    }
}

/// Protocol-independent task derived from a plugin challenge.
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

/// Network failures carry no URL: the API key travels in query strings and bodies.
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

/// Waits one poll interval, never past `deadline`.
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
