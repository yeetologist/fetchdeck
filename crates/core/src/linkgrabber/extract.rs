use std::collections::HashSet;
use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Serialize};
use url::Url;

static URL_CANDIDATE_RE: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r#"(?i)\b(?:https?|ftp)://[^\s<>"'`]+"#).unwrap_or_else(|_| unreachable!())
});

/// A validated URL extracted from raw clipboard text, HTML, or container output.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExtractedLink {
    pub url: String,
    pub host: String,
    pub suggested_filename: Option<String>,
}

/// Extracts, trims, validates, and deduplicates `http://`, `https://`, and `ftp://` URLs
/// from raw text or HTML while preserving first-seen order.
#[must_use]
pub fn extract_urls(text: &str) -> Vec<ExtractedLink> {
    let mut seen = HashSet::new();
    let mut results = Vec::new();

    for m in URL_CANDIDATE_RE.find_iter(text) {
        let cleaned = trim_trailing_punctuation(m.as_str());
        let Ok(parsed) = Url::parse(cleaned) else {
            continue;
        };
        let Some(host) = parsed.host_str().map(str::to_ascii_lowercase) else {
            continue;
        };
        let normalized_url = parsed.as_str().to_owned();
        if !seen.insert(normalized_url.clone()) {
            continue;
        }
        let suggested_filename = extract_filename_from_url(&parsed);
        results.push(ExtractedLink {
            url: normalized_url,
            host,
            suggested_filename,
        });
    }

    results
}

fn trim_trailing_punctuation(mut s: &str) -> &str {
    loop {
        if let Some(stripped) = s.strip_suffix(['.', ',', ';', ':', '!', '?', ']', '}']) {
            s = stripped;
            continue;
        }
        if let Some(stripped) = s.strip_suffix(')') {
            let opens = stripped.bytes().filter(|&b| b == b'(').count();
            let closes = stripped.bytes().filter(|&b| b == b')').count();
            if closes >= opens {
                s = stripped;
                continue;
            }
        }
        break;
    }
    s
}

fn extract_filename_from_url(url: &Url) -> Option<String> {
    // "/video/123/some-title/" names the link "some-title", not the placeholder.
    let last_segment = url.path().trim_end_matches('/').rsplit('/').next()?;
    if last_segment.is_empty() {
        return None;
    }
    let decoded = percent_decode(last_segment);
    (!decoded.is_empty()).then_some(decoded)
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let (Some(hi), Some(lo)) = (hex_nibble(bytes[i + 1]), hex_nibble(bytes[i + 2]))
        {
            out.push((hi << 4) | lo);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

const fn hex_nibble(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}
