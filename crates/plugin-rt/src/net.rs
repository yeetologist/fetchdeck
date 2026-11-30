use std::collections::BTreeMap;
use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;

use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use reqwest::{Client, Method, Url, redirect};
use serde::{Deserialize, Serialize};

use crate::ProxySlot;

const MAX_REDIRECTS: usize = 10;
const MAX_BODY: usize = 8 * 1024 * 1024;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug, Default, Deserialize)]
pub(crate) struct FetchOptions {
    method: Option<String>,
    #[serde(default)]
    headers: BTreeMap<String, String>,
    body: Option<String>,
}

#[cfg(feature = "replay")]
impl FetchOptions {
    pub(crate) fn method(&self) -> &str {
        self.method.as_deref().unwrap_or("GET")
    }

    pub(crate) fn body(&self) -> Option<&str> {
        self.body.as_deref()
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FetchResponse {
    status: u16,
    final_url: String,
    headers: BTreeMap<String, String>,
    text: String,
}

#[cfg(feature = "replay")]
pub(crate) fn replay_fetch(
    entries: &[crate::RecordedResponse],
    method: &str,
    url: &str,
    body: Option<&str>,
) -> Result<FetchResponse, String> {
    let Some(entry) = entries.iter().find(|e| {
        e.method == method
            && e.url == url
            && e.body_contains
                .iter()
                .all(|needle| body.is_some_and(|b| b.contains(needle.as_str())))
    }) else {
        return Err(format!("no recorded response for {method} {url}"));
    };
    Ok(FetchResponse {
        status: entry.status,
        final_url: entry.final_url.clone().unwrap_or_else(|| entry.url.clone()),
        headers: entry.headers.clone(),
        text: entry.text.clone(),
    })
}

/// Loopback, private, link-local, CGNAT, unspecified and broadcast ranges (v4, v6, v4-mapped).
pub(crate) fn is_private(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let [a, b, ..] = v4.octets();
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || (a == 100 && (b & 0xC0) == 64)
        }
        IpAddr::V6(v6) => {
            let first = v6.segments()[0];
            v6.is_loopback()
                || v6.is_unspecified()
                || (first & 0xFE00) == 0xFC00
                || (first & 0xFFC0) == 0xFE80
                || v6
                    .to_ipv4_mapped()
                    .is_some_and(|v4| is_private(IpAddr::V4(v4)))
        }
    }
}

/// DNS resolver that drops private addresses so a hostname cannot point plugins at the LAN.
struct PublicOnly;

impl Resolve for PublicOnly {
    fn resolve(&self, name: Name) -> Resolving {
        Box::pin(async move {
            let host = name.as_str().to_owned();
            let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host.as_str(), 0))
                .await?
                .filter(|addr| !is_private(addr.ip()))
                .collect();
            if addrs.is_empty() {
                return Err(format!("{host} resolves only to non-public addresses").into());
            }
            Ok(Box::new(addrs.into_iter()) as Addrs)
        })
    }
}

fn check_url(url: &Url, allow_private: bool) -> Result<(), String> {
    if !matches!(url.scheme(), "http" | "https") {
        return Err(format!("scheme {} is not allowed", url.scheme()));
    }
    let literal = match url.host() {
        Some(url::Host::Ipv4(ip)) => Some(IpAddr::V4(ip)),
        Some(url::Host::Ipv6(ip)) => Some(IpAddr::V6(ip)),
        _ => None,
    };
    match literal {
        Some(ip) if !allow_private && is_private(ip) => Err(format!("address {ip} is not public")),
        _ => Ok(()),
    }
}

/// One client per plugin: its cookie jar is that plugin's session.
pub(crate) fn client(allow_private: bool, proxy: &ProxySlot) -> reqwest::Result<Client> {
    let policy = redirect::Policy::custom(move |attempt| {
        if attempt.previous().len() >= MAX_REDIRECTS {
            attempt.error("too many redirects")
        } else if let Err(reason) = check_url(attempt.url(), allow_private) {
            attempt.error(reason)
        } else {
            attempt.follow()
        }
    });
    let slot = Arc::clone(proxy);
    let builder = Client::builder()
        .cookie_store(true)
        .timeout(REQUEST_TIMEOUT)
        .redirect(policy)
        .proxy(reqwest::Proxy::custom(move |url| {
            slot.read()
                .ok()
                .and_then(|guard| guard.as_ref().and_then(|pick| pick(url)))
        }));
    // shortcut: through a proxy, hostnames resolve at the proxy, so the public-only DNS check does not apply to them; the user chose that proxy
    if allow_private {
        builder.build()
    } else {
        builder.dns_resolver(Arc::new(PublicOnly)).build()
    }
}

pub(crate) async fn fetch(
    client: &Client,
    url: &str,
    options: FetchOptions,
    allow_private: bool,
) -> Result<FetchResponse, String> {
    let url = Url::parse(url).map_err(|e| format!("invalid url {url}: {e}"))?;
    check_url(&url, allow_private)?;
    let method = match options.method.as_deref().unwrap_or("GET") {
        "GET" => Method::GET,
        "POST" => Method::POST,
        "HEAD" => Method::HEAD,
        other => return Err(format!("method {other} is not allowed")),
    };
    let mut request = client.request(method, url);
    for (name, value) in &options.headers {
        request = request.header(name, value);
    }
    if let Some(body) = options.body {
        request = request.body(body);
    }
    let mut response = request.send().await.map_err(|e| e.to_string())?;
    let mut headers = BTreeMap::<String, String>::new();
    for (name, value) in response.headers() {
        let value = String::from_utf8_lossy(value.as_bytes());
        headers
            .entry(name.as_str().to_owned())
            .and_modify(|joined| {
                joined.push_str(", ");
                joined.push_str(&value);
            })
            .or_insert_with(|| value.into_owned());
    }
    let (status, final_url) = (response.status().as_u16(), response.url().to_string());
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
        let room = MAX_BODY - body.len();
        body.extend_from_slice(&chunk[..chunk.len().min(room)]);
        if chunk.len() >= room {
            break;
        }
    }
    Ok(FetchResponse {
        status,
        final_url,
        headers,
        text: String::from_utf8_lossy(&body).into_owned(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn private_ranges_are_detected() {
        for ip in [
            "127.0.0.1",
            "10.1.2.3",
            "192.168.1.1",
            "172.16.0.1",
            "169.254.1.1",
            "100.64.0.1",
            "0.0.0.0",
            "::1",
            "fd00::1",
            "fe80::1",
            "::ffff:192.168.0.1",
        ] {
            assert!(
                is_private(ip.parse().expect("ip")),
                "{ip} should be private"
            );
        }
        for ip in ["1.1.1.1", "8.8.8.8", "2606:4700::1111", "100.128.0.1"] {
            assert!(
                !is_private(ip.parse().expect("ip")),
                "{ip} should be public"
            );
        }
    }

    #[test]
    fn only_http_and_public_literals_pass() {
        let check = |u: &str, allow| check_url(&Url::parse(u).expect("url"), allow);
        assert!(check("https://example.com/a", false).is_ok());
        assert!(check("file:///etc/passwd", true).is_err());
        assert!(check("http://127.0.0.1:8080/", false).is_err());
        assert!(check("http://[::1]/", false).is_err());
        assert!(check("http://127.0.0.1:8080/", true).is_ok());
    }
}
