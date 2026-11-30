//! HTTP / SOCKS5 proxies, optionally per domain (ADR-032), edited as one line per rule.

use std::sync::{Arc, RwLock};

use serde::{Deserialize, Serialize};
use url::Url;

use crate::linkgrabber::domain_covers;

/// A proxy URL and the domains that must use it; no domains makes it the default proxy.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProxyRule {
    pub proxy: String,
    #[serde(default)]
    pub domains: Vec<String>,
}

/// Picks the proxy URL for a request URL at call time, so edits apply without new clients.
pub(crate) type Selector = Arc<dyn Fn(&Url) -> Option<Url> + Send + Sync>;

/// Parses `<proxy-url> [domain ...]` lines; blank lines and `#` comments are skipped.
pub fn parse_proxy_rules(text: &str) -> Result<Vec<ProxyRule>, String> {
    let mut rules: Vec<ProxyRule> = Vec::new();
    for (index, raw) in text.lines().enumerate() {
        let line = raw.trim();
        let number = index + 1;
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let mut tokens = line.split_whitespace();
        let raw_proxy = tokens.next().unwrap_or_default();
        let url = Url::parse(raw_proxy)
            .map_err(|_| format!("line {number}: invalid proxy URL '{raw_proxy}'"))?;
        if !matches!(url.scheme(), "http" | "https" | "socks5" | "socks5h") {
            return Err(format!(
                "line {number}: unsupported proxy scheme '{}'",
                url.scheme()
            ));
        }
        if url.host_str().is_none_or(str::is_empty) {
            return Err(format!("line {number}: proxy URL needs a host"));
        }
        if url.port().is_none() && url.port_or_known_default().is_none() {
            return Err(format!("line {number}: proxy URL needs a port"));
        }
        reqwest::Proxy::all(raw_proxy)
            .map_err(|e| format!("line {number}: proxy URL rejected: {e}"))?;
        let mut domains = Vec::new();
        for token in tokens {
            let domain = token.to_ascii_lowercase();
            if domain.contains(['/', ':', ' ']) {
                return Err(format!("line {number}: invalid domain '{token}'"));
            }
            domains.push(domain);
        }
        if domains.is_empty() && rules.iter().any(|rule| rule.domains.is_empty()) {
            return Err(format!("line {number}: second default proxy"));
        }
        rules.push(ProxyRule {
            proxy: raw_proxy.to_owned(),
            domains,
        });
    }
    Ok(rules)
}

/// Inverse of [`parse_proxy_rules`], for showing the saved rules in the Settings form.
#[must_use]
pub fn format_proxy_rules(rules: &[ProxyRule]) -> String {
    let mut lines = Vec::with_capacity(rules.len());
    for rule in rules {
        let mut line = rule.proxy.clone();
        for domain in &rule.domains {
            line.push(' ');
            line.push_str(domain);
        }
        lines.push(line);
    }
    lines.join("\n")
}

/// The proxy covering `host` (longest domain wins), else the default proxy, else direct.
#[must_use]
pub(crate) fn select<'a>(rules: &'a [ProxyRule], host: &str) -> Option<&'a str> {
    let host = host.to_ascii_lowercase();
    rules
        .iter()
        .flat_map(|rule| rule.domains.iter().map(move |domain| (rule, domain)))
        .filter(|(_, domain)| domain_covers(domain, &host))
        .max_by_key(|(_, domain)| domain.len())
        .map(|(rule, _)| rule.proxy.as_str())
        .or_else(|| {
            rules
                .iter()
                .find(|rule| rule.domains.is_empty())
                .map(|rule| rule.proxy.as_str())
        })
}

/// A live selector over `rules`, shared by the download engine and the plugin host.
pub(crate) fn selector(rules: Arc<RwLock<Vec<ProxyRule>>>) -> Selector {
    Arc::new(move |url: &Url| {
        let host = url.host_str()?;
        let guard = rules.read().ok()?;
        Url::parse(select(&guard, host)?).ok()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rule(proxy: &str, domains: &[&str]) -> ProxyRule {
        ProxyRule {
            proxy: proxy.to_owned(),
            domains: domains.iter().map(|d| (*d).to_owned()).collect(),
        }
    }

    #[test]
    fn parses_rules_skipping_comments_and_blank_lines() {
        let text = "# proxies\n\nhttp://user:pass@127.0.0.1:8080\nsocks5://Proxy.Example:1080 Files.Example.COM\n# done\n";
        assert_eq!(
            parse_proxy_rules(text).expect("valid"),
            [
                rule("http://user:pass@127.0.0.1:8080", &[]),
                rule("socks5://Proxy.Example:1080", &["files.example.com"]),
            ]
        );
        assert_eq!(
            parse_proxy_rules(" \n# only comments\n").expect("empty"),
            []
        );
    }

    #[test]
    fn accepts_http_and_socks_schemes_with_default_ports() {
        assert_eq!(
            parse_proxy_rules("http://proxy.example example.com").expect("default http port"),
            [rule("http://proxy.example", &["example.com"])]
        );
        assert_eq!(
            parse_proxy_rules("https://proxy.example:8443 example.com").expect("https"),
            [rule("https://proxy.example:8443", &["example.com"])]
        );
        assert_eq!(
            parse_proxy_rules("socks5h://proxy.example:1080 example.com").expect("socks5h"),
            [rule("socks5h://proxy.example:1080", &["example.com"])]
        );
    }

    #[test]
    fn reports_errors_with_their_line_number() {
        for (text, expected) in [
            (
                "http://a.example:8080\nftp://b.example:21",
                "line 2: unsupported proxy scheme 'ftp'",
            ),
            ("notaurl", "line 1: invalid proxy URL 'notaurl'"),
            ("socks5://", "line 1: proxy URL needs a host"),
            (
                "socks5://proxy.example example.com",
                "line 1: proxy URL needs a port",
            ),
            (
                "http://proxy.example\nhttps://other.example",
                "line 2: second default proxy",
            ),
            ("http://proxy.example a/b", "line 1: invalid domain 'a/b'"),
            ("http://proxy.example a:80", "line 1: invalid domain 'a:80'"),
            ("not a url", "line 1: invalid proxy URL 'not'"),
        ] {
            assert_eq!(parse_proxy_rules(text), Err(expected.to_owned()), "{text}");
        }
    }

    #[test]
    fn format_round_trips_through_parse() {
        let rules = [
            rule("http://127.0.0.1:8080", &[]),
            rule(
                "socks5://proxy.example:1080",
                &["example.com", "sub.example.com"],
            ),
        ];
        assert_eq!(
            format_proxy_rules(&rules),
            "http://127.0.0.1:8080\nsocks5://proxy.example:1080 example.com sub.example.com"
        );
        assert_eq!(
            parse_proxy_rules(&format_proxy_rules(&rules)),
            Ok(rules.to_vec())
        );
        assert_eq!(format_proxy_rules(&[]), "");
    }

    #[test]
    fn select_uses_subdomains_prefers_the_longest_and_falls_back_to_default() {
        let rules = [
            rule("http://default.example:8080", &[]),
            rule("socks5://wide.example:1080", &["example.com"]),
            rule("socks5://narrow.example:1080", &["files.example.com"]),
        ];
        assert_eq!(
            select(&rules, "www.example.com"),
            Some("socks5://wide.example:1080")
        );
        assert_eq!(
            select(&rules, "cdn.files.example.com"),
            Some("socks5://narrow.example:1080")
        );
        assert_eq!(
            select(&rules, "Files.Example.com"),
            Some("socks5://narrow.example:1080")
        );
        assert_eq!(
            select(&rules, "unrelated.net"),
            Some("http://default.example:8080")
        );
        assert_eq!(
            select(&rules, "notexample.com"),
            Some("http://default.example:8080")
        );
        assert_eq!(
            select(
                &[rule("socks5://a.example:1080", &["example.com"])],
                "other.net"
            ),
            None
        );
        assert_eq!(select(&[], "example.com"), None);
    }

    #[test]
    fn selector_reads_the_rules_at_call_time() {
        let rules = Arc::new(RwLock::new(Vec::new()));
        let pick = selector(Arc::clone(&rules));
        let url = Url::parse("http://example.invalid/file.bin").expect("url");
        assert_eq!(pick(&url), None);
        *rules.write().expect("lock") =
            parse_proxy_rules("http://127.0.0.1:8080 example.invalid").expect("rules");
        assert_eq!(
            pick(&url).map(|proxy| proxy.to_string()),
            Some("http://127.0.0.1:8080/".to_owned())
        );
    }
}
