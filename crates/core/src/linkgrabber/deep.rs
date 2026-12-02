use std::collections::HashSet;
use std::sync::LazyLock;

use futures_util::StreamExt;
use regex::Regex;
use reqwest::header::{ACCEPT, ACCEPT_LANGUAGE, CONTENT_TYPE, USER_AGENT};
use url::Url;

use crate::linkgrabber::extract::extract_urls;
use crate::linkgrabber::naming::{FileType, ParsedFilename};

/// Maximum HTML/text response size read during deep link analysis (5 MiB).
const MAX_DEEP_PAGE_BYTES: usize = 5 * 1024 * 1024;

/// Browser-like User-Agent used for fetching web pages during deep analysis.
const DEEP_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/// Static page asset extensions skipped during deep analysis.
const IGNORED_ASSET_EXTENSIONS: &[&str] = &[
    "css", "js", "mjs", "cjs", "ico", "svg", "map", "woff", "woff2", "ttf", "eot", "otf",
];

/// Web markup / data extensions classified as `FileType::Document` that are not direct downloads.
const NON_DOWNLOAD_DOC_EXTENSIONS: &[&str] =
    &["html", "htm", "xhtml", "xml", "json", "yaml", "yml"];

/// `<link rel="...">` relations that represent page metadata or assets rather than downloads.
const IGNORED_LINK_RELS: &[&str] = &[
    "stylesheet",
    "icon",
    "shortcut",
    "apple-touch-icon",
    "mask-icon",
    "manifest",
    "preload",
    "modulepreload",
    "preconnect",
    "dns-prefetch",
    "canonical",
    "alternate",
    "search",
    "pingback",
    "shortlink",
    "author",
    "license",
    "help",
];

/// `<meta property/name="...">` keys whose `content` attribute holds a media URL.
const MEDIA_META_KEYS: &[&str] = &[
    "og:video",
    "og:video:url",
    "og:video:secure_url",
    "og:image",
    "og:image:url",
    "og:image:secure_url",
    "og:audio",
    "og:audio:url",
    "og:audio:secure_url",
    "twitter:image",
    "twitter:image:src",
    "twitter:player:stream",
];

static TITLE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?is)<title\b[^>]*>(.*?)</title>").unwrap_or_else(|_| unreachable!())
});

static BASE_TAG_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?is)<base\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))"#)
        .unwrap_or_else(|_| unreachable!())
});

static BASE_TAG_FULL_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?is)<base\b[^>]*>").unwrap_or_else(|_| unreachable!()));

static LINK_TAG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?is)<link\b[^>]*>").unwrap_or_else(|_| unreachable!()));

static META_TAG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?is)<meta\b[^>]*>").unwrap_or_else(|_| unreachable!()));

static ATTR_URL_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r#"(?is)\b(?:href|src|data-src|data-href|data-url|data-original|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))"#,
    )
    .unwrap_or_else(|_| unreachable!())
});

static SRCSET_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?is)\b(?:data-)?srcset\s*=\s*(?:"([^"]*)"|'([^']*)')"#)
        .unwrap_or_else(|_| unreachable!())
});

static REL_ATTR_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?is)\brel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))"#)
        .unwrap_or_else(|_| unreachable!())
});

static META_KEY_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?is)\b(?:property|name)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))"#)
        .unwrap_or_else(|_| unreachable!())
});

static META_CONTENT_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?is)\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))"#)
        .unwrap_or_else(|_| unreachable!())
});

static NUMERIC_ENTITY_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"&#(?:x([0-9a-fA-F]{1,6})|([0-9]{1,7}));").unwrap_or_else(|_| unreachable!())
});

/// Result of deep-analyzing a fetched HTML or text page.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DeepAnalysisResult {
    pub title: Option<String>,
    pub urls: Vec<String>,
}

/// Outcome of fetching and scanning a page during deep link analysis.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DeepFetchOutcome {
    /// Page was HTML/text and yielded one or more extracted URLs.
    Analyzed(DeepAnalysisResult),
    /// Target was binary/non-HTML or yielded no extractable links (not an error).
    NotAnalyzable,
    /// Network or non-2xx HTTP error prevented reading the page.
    Failed(String),
}

/// Fetches `url` with browser-like headers and extracts embedded links if the response is an
/// HTML or text document.
pub async fn fetch_and_extract_page(client: &reqwest::Client, url: &str) -> DeepFetchOutcome {
    let response = match client
        .get(url)
        .header(USER_AGENT, DEEP_USER_AGENT)
        .header(
            ACCEPT,
            "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        )
        .header(ACCEPT_LANGUAGE, "en-US,en;q=0.9")
        .send()
        .await
    {
        Ok(resp) => resp,
        Err(err) => {
            return DeepFetchOutcome::Failed(format!("Deep analyze failed for {url}: {err}"));
        }
    };
    if !response.status().is_success() {
        return DeepFetchOutcome::Failed(format!(
            "Deep analyze failed for {url}: HTTP {}",
            response.status().as_u16()
        ));
    }

    let content_type = response
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok());
    if !is_analyzable_content_type(content_type) {
        return DeepFetchOutcome::NotAnalyzable;
    }
    let missing_content_type = content_type.is_none();

    let final_url = response.url().clone();
    let body = match read_capped_body(response, MAX_DEEP_PAGE_BYTES).await {
        Ok(bytes) => bytes,
        Err(err) => {
            return DeepFetchOutcome::Failed(format!("Deep analyze failed for {url}: {err}"));
        }
    };
    if missing_content_type && body.contains(&0) {
        return DeepFetchOutcome::NotAnalyzable;
    }

    let html = String::from_utf8_lossy(&body);
    let result = extract_deep_links(&html, &final_url);
    if result.urls.is_empty() {
        DeepFetchOutcome::NotAnalyzable
    } else {
        DeepFetchOutcome::Analyzed(result)
    }
}

/// Returns `true` when `raw_url`'s path ends in a recognized downloadable file extension
/// (video, audio, image, archive, document, executable, subtitle, or hash — excluding web
/// markup/data files and static page assets).
#[must_use]
pub fn is_direct_downloadable_url(raw_url: &str) -> bool {
    let Ok(parsed) = Url::parse(raw_url) else {
        return false;
    };
    if has_ignored_asset_extension(&parsed) {
        return false;
    }
    let Some(segment) = parsed.path_segments().and_then(|mut s| s.next_back()) else {
        return false;
    };
    if segment.is_empty() {
        return false;
    }
    let parsed_name = ParsedFilename::parse(segment);
    if parsed_name.file_type() == FileType::Unknown {
        return false;
    }
    if let Some(ext) = parsed_name.extension() {
        let lower = ext.trim_start_matches('.').to_ascii_lowercase();
        if NON_DOWNLOAD_DOC_EXTENSIONS.contains(&lower.as_str()) {
            return false;
        }
    }
    true
}

/// Extracts the document `<title>` and all non-asset links from an HTML or text document.
#[must_use]
pub fn extract_deep_links(html: &str, page_url: &Url) -> DeepAnalysisResult {
    let title = extract_title(html);
    let base_url = extract_base_url(html, page_url).unwrap_or_else(|| page_url.clone());
    let cleaned_html = strip_ignored_link_tags(html);

    let mut seen = HashSet::new();
    let mut urls = Vec::new();
    let self_key = strip_fragment(page_url);

    let mut push_raw = |raw: &str| {
        if let Some(resolved) = resolve_candidate(raw, &base_url, &self_key)
            && seen.insert(resolved.clone())
        {
            urls.push(resolved);
        }
    };

    for cap in ATTR_URL_RE.captures_iter(&cleaned_html) {
        if let Some(val) = first_group(&cap, &[1, 2, 3]) {
            push_raw(val);
        }
    }

    for cap in SRCSET_RE.captures_iter(&cleaned_html) {
        if let Some(val) = first_group(&cap, &[1, 2]) {
            for entry in val.split(',') {
                if let Some(candidate) = entry.split_whitespace().next() {
                    push_raw(candidate);
                }
            }
        }
    }

    for m in META_TAG_RE.find_iter(&cleaned_html) {
        let tag = m.as_str();
        let Some(key_cap) = META_KEY_RE.captures(tag) else {
            continue;
        };
        let Some(key) = first_group(&key_cap, &[1, 2, 3]) else {
            continue;
        };
        let key_lower = key.trim().to_ascii_lowercase();
        if !MEDIA_META_KEYS.contains(&key_lower.as_str()) {
            continue;
        }
        if let Some(content_cap) = META_CONTENT_RE.captures(tag)
            && let Some(content) = first_group(&content_cap, &[1, 2, 3])
        {
            push_raw(content);
        }
    }

    // Also harvest plain-text and JSON-escaped URLs (e.g. `https:\/\/example.com\/file.zip`).
    let unescaped = cleaned_html.replace(r"\/", "/").replace("&amp;", "&");
    for item in extract_urls(&unescaped) {
        push_raw(&item.url);
    }

    DeepAnalysisResult { title, urls }
}

fn is_analyzable_content_type(content_type: Option<&str>) -> bool {
    let Some(raw) = content_type else {
        return true;
    };
    let mime = raw
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    matches!(
        mime.as_str(),
        "text/html" | "application/xhtml+xml" | "text/plain" | "text/xml" | "application/xml"
    )
}

async fn read_capped_body(
    response: reqwest::Response,
    max_bytes: usize,
) -> Result<Vec<u8>, reqwest::Error> {
    let mut stream = response.bytes_stream();
    let mut buf = Vec::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk?;
        let remaining = max_bytes.saturating_sub(buf.len());
        if remaining == 0 {
            break;
        }
        let take = chunk.len().min(remaining);
        buf.extend_from_slice(&chunk[..take]);
        if buf.len() >= max_bytes {
            break;
        }
    }
    Ok(buf)
}

fn extract_title(html: &str) -> Option<String> {
    let raw = TITLE_RE.captures(html)?.get(1)?.as_str();
    let decoded = decode_html_entities(raw);
    let collapsed: String = decoded.split_whitespace().collect::<Vec<_>>().join(" ");
    (!collapsed.is_empty()).then_some(collapsed)
}

fn extract_base_url(html: &str, page_url: &Url) -> Option<Url> {
    let cap = BASE_TAG_RE.captures(html)?;
    let href = first_group(&cap, &[1, 2, 3])?;
    let decoded = decode_html_entities(href.trim());
    page_url.join(&decoded).ok()
}

fn strip_ignored_link_tags(html: &str) -> String {
    let without_base = BASE_TAG_FULL_RE.replace_all(html, "");
    LINK_TAG_RE
        .replace_all(&without_base, |caps: &regex::Captures<'_>| {
            let tag = caps.get(0).map_or("", |m| m.as_str());
            let Some(rel_cap) = REL_ATTR_RE.captures(tag) else {
                return tag.to_owned();
            };
            let Some(rel_val) = first_group(&rel_cap, &[1, 2, 3]) else {
                return tag.to_owned();
            };
            let is_ignored = rel_val
                .split_whitespace()
                .any(|tok| IGNORED_LINK_RELS.contains(&tok.to_ascii_lowercase().as_str()));
            if is_ignored {
                String::new()
            } else {
                tag.to_owned()
            }
        })
        .into_owned()
}

fn resolve_candidate(raw: &str, base_url: &Url, self_key: &str) -> Option<String> {
    let decoded = decode_html_entities(raw.trim());
    let trimmed = decoded.trim();
    if trimmed.is_empty() || trimmed.starts_with('#') {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("javascript:")
        || lower.starts_with("mailto:")
        || lower.starts_with("data:")
        || lower.starts_with("tel:")
        || lower.starts_with("blob:")
        || lower.starts_with("about:")
    {
        return None;
    }

    let parsed = base_url.join(trimmed).ok()?;
    if !matches!(parsed.scheme(), "http" | "https" | "ftp") {
        return None;
    }
    parsed.host_str()?;
    if strip_fragment(&parsed) == self_key {
        return None;
    }
    if has_ignored_asset_extension(&parsed) {
        return None;
    }
    Some(parsed.into())
}

fn has_ignored_asset_extension(url: &Url) -> bool {
    let Some(segment) = url.path().rsplit('/').next() else {
        return false;
    };
    let Some((_, ext)) = segment.rsplit_once('.') else {
        return false;
    };
    IGNORED_ASSET_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str())
}

fn strip_fragment(url: &Url) -> String {
    let mut copy = url.clone();
    copy.set_fragment(None);
    copy.into()
}

fn first_group<'a>(cap: &'a regex::Captures<'a>, indices: &[usize]) -> Option<&'a str> {
    indices
        .iter()
        .find_map(|&idx| cap.get(idx).map(|m| m.as_str()))
}

fn decode_html_entities(input: &str) -> String {
    let numeric = NUMERIC_ENTITY_RE.replace_all(input, |caps: &regex::Captures<'_>| {
        let code = if let Some(hex) = caps.get(1) {
            u32::from_str_radix(hex.as_str(), 16).ok()
        } else if let Some(dec) = caps.get(2) {
            dec.as_str().parse::<u32>().ok()
        } else {
            None
        };
        code.and_then(char::from_u32)
            .map_or_else(|| caps[0].to_owned(), |c| c.to_string())
    });

    numeric
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&nbsp;", " ")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(s: &str) -> Url {
        Url::parse(s).unwrap_or_else(|_| unreachable!())
    }

    #[test]
    fn extracts_title_attributes_srcset_meta_and_json_urls() {
        let html = r#"
            <!doctype html>
            <html>
              <head>
                <title>  My &amp; Cool &#39;Album&#39;  </title>
                <link rel="stylesheet" href="/assets/app.css">
                <link rel="shortcut icon" href="/favicon.ico">
                <link rel="canonical" href="https://example.com/page">
                <meta property="og:video" content="https://cdn.example.com/clip.mp4">
              </head>
              <body>
                <a href="/files/archive.zip">Archive</a>
                <a href="https://example.com/page#top">Self</a>
                <a href="javascript:void(0)">JS</a>
                <a href="mailto:test@example.com">Mail</a>
                <img src="/img/photo.jpg" srcset="/img/photo-2x.jpg 2x, /img/photo-3x.jpg 3x">
                <video poster="/img/thumb.png"><source data-src="https://cdn.example.com/hd.mkv"></video>
                <iframe src="https://embed.example.com/player/42"></iframe>
                <script src="/static/bundle.js"></script>
                <script>var x = {"dl":"https:\/\/host.example.org\/file\/abc.7z"};</script>
              </body>
            </html>
        "#;

        let res = extract_deep_links(html, &url("https://example.com/page"));
        assert_eq!(res.title.as_deref(), Some("My & Cool 'Album'"));
        assert!(
            res.urls
                .contains(&"https://example.com/files/archive.zip".to_owned())
        );
        assert!(
            res.urls
                .contains(&"https://example.com/img/photo.jpg".to_owned())
        );
        assert!(
            res.urls
                .contains(&"https://example.com/img/photo-2x.jpg".to_owned())
        );
        assert!(
            res.urls
                .contains(&"https://example.com/img/photo-3x.jpg".to_owned())
        );
        assert!(
            res.urls
                .contains(&"https://example.com/img/thumb.png".to_owned())
        );
        assert!(
            res.urls
                .contains(&"https://cdn.example.com/hd.mkv".to_owned())
        );
        assert!(
            res.urls
                .contains(&"https://embed.example.com/player/42".to_owned())
        );
        assert!(
            res.urls
                .contains(&"https://cdn.example.com/clip.mp4".to_owned())
        );
        assert!(
            res.urls
                .contains(&"https://host.example.org/file/abc.7z".to_owned())
        );

        // Filtered noise & self-links:
        assert!(!res.urls.iter().any(|u| u.contains("/app.css")));
        assert!(!res.urls.iter().any(|u| u.contains("/bundle.js")));
        assert!(!res.urls.iter().any(|u| u.contains("/favicon.ico")));
        assert!(
            !res.urls
                .iter()
                .any(|u| u.starts_with("https://example.com/page"))
        );
    }

    #[test]
    fn respects_base_href_for_relative_urls() {
        let html = r#"
            <html>
              <head><base href="https://mirror.example.com/sub/"></head>
              <body><a href="pack.rar">Pack</a></body>
            </html>
        "#;
        let res = extract_deep_links(html, &url("https://example.com/index.html"));
        assert_eq!(res.urls, vec!["https://mirror.example.com/sub/pack.rar"]);
    }

    #[test]
    fn content_type_gate_accepts_html_and_rejects_binary() {
        assert!(is_analyzable_content_type(Some("text/html; charset=utf-8")));
        assert!(is_analyzable_content_type(Some("application/xhtml+xml")));
        assert!(is_analyzable_content_type(Some("text/plain")));
        assert!(is_analyzable_content_type(None));
        assert!(!is_analyzable_content_type(Some("application/zip")));
        assert!(!is_analyzable_content_type(Some("video/mp4")));
        assert!(!is_analyzable_content_type(Some("text/css")));
    }

    #[test]
    fn direct_downloadable_url_accepts_media_and_archives_and_rejects_web_pages() {
        assert!(is_direct_downloadable_url(
            "https://cdn.example.com/videos/clip.mp4"
        ));
        assert!(is_direct_downloadable_url(
            "https://static.example.com/thumbs/9_240.jpg?v=1"
        ));
        assert!(is_direct_downloadable_url(
            "https://files.example.com/release.part01.rar"
        ));
        assert!(is_direct_downloadable_url(
            "https://docs.example.com/manual.pdf"
        ));

        assert!(!is_direct_downloadable_url(
            "https://www.eporner.com/tag/petite-i9bW3Tar/"
        ));
        assert!(!is_direct_downloadable_url(
            "https://example.com/category/featured"
        ));
        assert!(!is_direct_downloadable_url(
            "https://example.com/index.html"
        ));
        assert!(!is_direct_downloadable_url(
            "https://example.com/api/feed.json"
        ));
        assert!(!is_direct_downloadable_url(
            "https://example.com/assets/logo.svg"
        ));
        assert!(!is_direct_downloadable_url(
            "https://example.com/assets/app.css"
        ));
    }
}
