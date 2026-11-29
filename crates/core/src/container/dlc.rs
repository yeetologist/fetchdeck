use std::collections::HashSet;
use std::sync::LazyLock;
use std::time::Duration;

use quick_xml::Reader;
use quick_xml::events::Event;
use regex::Regex;
use url::{Url, form_urlencoded};

use crate::container::{
    ContainerDocument, ContainerError, ContainerHeader, ContainerKind, ContainerLink,
    ContainerPackage,
};
use crate::crypto::{
    aes128_cbc_encrypt_nopad, aes128_ecb_decrypt_nopad, aes128_ecb_decrypt_pkcs7_or_nopad,
    base64_decode_lenient, base64_encode, jd_aes_cbc_decrypt,
};

/// Static AES-128-ECB key used to unwrap the DLC key-service `<rc>` response.
pub const DLC_SERVICE_KEY: [u8; 16] = [
    0x44, 0x7E, 0x78, 0x73, 0x51, 0xE6, 0x0E, 0x2C, 0x6A, 0x96, 0xB3, 0x96, 0x4B, 0xE0, 0xC9, 0xBD,
];

const DLC_ALLOWED_CHARS: &str =
    "QWERTZUIOPÜASDFGHJKLÖÄYXCVBNMqwertzuiopasdfghjklyxcvbnmöäü;:,._-&$%(){}#~+ 1234567890<>='\"/";

static DLC_WRAP_RE: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r"(?s)<dlc>(.*)</dlc>").unwrap_or_else(|_| unreachable!())
});

static PASSWORD_LIST_RE: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r#"(?s)^\s*\{\s*"(.*)"\s*\}\s*$"#).unwrap_or_else(|_| unreachable!())
});

static PASSWORD_SEP_RE: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r#""\s*,\s*""#).unwrap_or_else(|_| unreachable!())
});

static RC_TAG_RE: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r"(?s)<rc>(.*?)</rc>").unwrap_or_else(|_| unreachable!())
});

/// Pluggable DLC key resolver (ADR-007) decoupling offline container decryption from any
/// external key service endpoint.
pub trait DlcKeyResolver {
    fn resolve_key(&self, key_block_88: &str) -> Result<[u8; 16], ContainerError>;
}

/// Offline resolver holding a pre-resolved 16-byte AES key (for tests or cached keys).
#[derive(Debug, Clone)]
pub struct PlainKeyResolver(pub [u8; 16]);

impl DlcKeyResolver for PlainKeyResolver {
    fn resolve_key(&self, _key_block_88: &str) -> Result<[u8; 16], ContainerError> {
        Ok(self.0)
    }
}

/// Offline resolver that unwraps a recorded `<rc>` service response through `unwrap_service_key`.
#[derive(Debug, Clone)]
pub struct ServiceResponseResolver(pub String);

impl DlcKeyResolver for ServiceResponseResolver {
    fn resolve_key(&self, _key_block_88: &str) -> Result<[u8; 16], ContainerError> {
        unwrap_service_key(&self.0)
    }
}

/// Filters characters to the allowed DLC key/field character set.
#[must_use]
pub fn filter_dlc_string(input: &str) -> String {
    input
        .chars()
        .filter(|ch| DLC_ALLOWED_CHARS.contains(*ch))
        .collect()
}

/// Validates and splits a DLC container text into `(payload_b64, key_block_88)`.
pub fn split_dlc_envelope(raw: &str) -> Result<(String, String), ContainerError> {
    let trimmed = raw.trim();
    if trimmed.len() < 100 {
        return Err(ContainerError::InvalidFormat(
            "Invalid DLC: less than 100 bytes".to_owned(),
        ));
    }
    if !trimmed.is_ascii() {
        return Err(ContainerError::InvalidFormat(
            "Invalid DLC: non-ASCII characters in envelope".to_owned(),
        ));
    }
    let split_at = trimmed.len() - 88;
    let payload_b64 = trimmed[..split_at].trim().to_owned();
    let key_block = trimmed[split_at..].trim().to_owned();

    let valid_b64 = payload_b64
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'=' | b'\r' | b'\n'));
    if !valid_b64 {
        return Err(ContainerError::InvalidFormat(
            "Invalid DLC: illegal characters in base64 payload".to_owned(),
        ));
    }
    Ok((payload_b64, key_block))
}

/// Unwraps the Base64 `<rc>` response from a DLC key service into a 16-byte AES-128 key.
pub fn unwrap_service_key(rc_b64: &str) -> Result<[u8; 16], ContainerError> {
    let encrypted = base64_decode_lenient(rc_b64)?;
    let decrypted = aes128_ecb_decrypt_nopad(&encrypted, &DLC_SERVICE_KEY)?;
    let decrypted_str = String::from_utf8_lossy(&decrypted);
    let inner_bytes = base64_decode_lenient(&decrypted_str)?;
    let inner_str = String::from_utf8_lossy(&inner_bytes);
    let prefix: String = inner_str.chars().take(16).collect();
    let filtered = filter_dlc_string(&prefix);
    let key_bytes = filtered.as_bytes();
    if key_bytes.len() != 16 {
        return Err(ContainerError::KeyResolution(format!(
            "unwrapped DLC key length is {}, expected 16",
            key_bytes.len()
        )));
    }
    let mut key = [0u8; 16];
    key.copy_from_slice(key_bytes);
    Ok(key)
}

/// Decrypts a Base64-encoded DLC payload with the 16-byte AES-128 key.
/// Tries AES-128-CBC (PKCS7 then `NoPadding`), then falls back to legacy AES-128-ECB.
pub fn decrypt_dlc_payload(payload_b64: &str, key: &[u8; 16]) -> Result<String, ContainerError> {
    let ciphertext = base64_decode_lenient(payload_b64)?;

    let mut plain_xml: Option<String> = jd_aes_cbc_decrypt(&ciphertext, key, key)
        .ok()
        .and_then(|decrypted| {
            let b64_str = String::from_utf8_lossy(&decrypted);
            base64_decode_lenient(&b64_str).ok()
        })
        .map(|xml_bytes| String::from_utf8_lossy(&xml_bytes).into_owned());

    let needs_legacy_ecb = plain_xml
        .as_deref()
        .is_none_or(|xml| !xml.contains("<content"));
    if needs_legacy_ecb {
        plain_xml = aes128_ecb_decrypt_pkcs7_or_nopad(&ciphertext, key)
            .ok()
            .and_then(|decrypted| {
                let b64_str = String::from_utf8_lossy(&decrypted);
                base64_decode_lenient(&b64_str).ok()
            })
            .map(|xml_bytes| String::from_utf8_lossy(&xml_bytes).into_owned());
    }

    let Some(xml) = plain_xml else {
        return Err(ContainerError::InvalidFormat(
            "DLC payload decryption failed".to_owned(),
        ));
    };

    let normalized = extract_or_wrap_dlc_xml(&xml);
    Ok(filter_dlc_string(&normalized))
}

/// Encrypts DLC XML into a Base64 AES-128-CBC (`NoPadding`) payload.
pub fn encrypt_dlc_payload(xml: &str, key: &[u8; 16]) -> Result<String, ContainerError> {
    let mut b64 = base64_encode(xml.as_bytes());
    while !b64.len().is_multiple_of(16) {
        b64.push(' ');
    }
    let encrypted = aes128_cbc_encrypt_nopad(b64.as_bytes(), key, key)?;
    Ok(base64_encode(&encrypted))
}

fn extract_or_wrap_dlc_xml(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Some(caps) = DLC_WRAP_RE.captures(trimmed)
        && let Some(inner) = caps.get(1)
    {
        return format!("<dlc>{}</dlc>", inner.as_str().trim());
    }
    if trimmed.starts_with("<dlc") {
        trimmed.to_owned()
    } else {
        format!("<dlc>{trimmed}</dlc>")
    }
}

/// Parses DLC password syntax: `{"pw1","pw2"}` or single password.
#[must_use]
pub fn parse_passwords(raw: &str) -> Vec<String> {
    if raw.trim().is_empty() {
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut seen = HashSet::new();

    if let Some(caps) = PASSWORD_LIST_RE.captures(raw)
        && let Some(inner) = caps.get(1)
    {
        for item in PASSWORD_SEP_RE.split(inner.as_str()) {
            if seen.insert(item.to_owned()) {
                out.push(item.to_owned());
            }
        }
    }

    if out.is_empty() {
        out.push(raw.to_owned());
    }
    out
}

fn decode_b64_utf8(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    base64_decode_lenient(trimmed).map_or_else(
        |_| trimmed.to_owned(),
        |bytes| String::from_utf8_lossy(&bytes).into_owned(),
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum DlcXmlVersion {
    V1,
    V2,
    V3,
}

fn determine_version(header: &ContainerHeader) -> DlcXmlVersion {
    if header.dlc_xml_version.as_deref() == Some("20_02_2008") {
        return DlcXmlVersion::V3;
    }
    if header.generator_app.as_deref() == Some("jDownloader")
        && let Some(ver) = header.generator_version.as_deref()
        && let Ok(num) = ver.parse::<f64>()
        && num < 654.0
    {
        return DlcXmlVersion::V1;
    }
    DlcXmlVersion::V2
}

#[derive(Default)]
struct FileAccumulator {
    urls: Vec<String>,
    filenames: Vec<Option<String>>,
    sizes: Vec<Option<u64>>,
    passwords: Vec<String>,
    comments: Vec<String>,
}

impl FileAccumulator {
    fn clear(&mut self) {
        self.urls.clear();
        self.filenames.clear();
        self.sizes.clear();
        self.passwords.clear();
        self.comments.clear();
    }

    fn flush_into(&mut self, pkg: &mut ContainerPackage) {
        let combined_comment = (!self.comments.is_empty()).then(|| self.comments.join(" | "));
        for (idx, url) in self.urls.drain(..).enumerate() {
            let filename = self.filenames.get(idx).cloned().flatten();
            let size = self.sizes.get(idx).copied().flatten();
            let mut passwords = pkg.passwords.clone();
            for pw in &self.passwords {
                if !passwords.contains(pw) {
                    passwords.push(pw.clone());
                }
            }
            pkg.links.push(ContainerLink {
                url,
                filename,
                size,
                passwords,
                comment: combined_comment.clone(),
            });
        }
    }
}

fn parse_package_attrs(
    e: &quick_xml::events::BytesStart<'_>,
    version: DlcXmlVersion,
) -> ContainerPackage {
    let mut pkg = ContainerPackage::default();
    for attr in e.attributes().flatten() {
        let key = String::from_utf8_lossy(attr.key.as_ref()).to_ascii_lowercase();
        let val = attr
            .unescape_value()
            .map_or_default(std::borrow::Cow::into_owned);
        let decoded = if version == DlcXmlVersion::V3 {
            decode_b64_utf8(&val)
        } else {
            val
        };
        match key.as_str() {
            "name" if !decoded.is_empty() && decoded != "n.A." => pkg.name = Some(decoded),
            "passwords" => pkg.passwords = parse_passwords(&decoded),
            "comment" if !decoded.is_empty() => pkg.comment = Some(decoded),
            "category" if !decoded.is_empty() => pkg.category = Some(decoded),
            _ => {}
        }
    }
    pkg
}

fn apply_xml_text(
    parent_tag: &str,
    current_tag: &str,
    raw_text: String,
    version: DlcXmlVersion,
    header: &mut ContainerHeader,
    tribute_items: &mut Vec<String>,
    file: &mut FileAccumulator,
) {
    let decode_field = |text: String| -> String {
        if version == DlcXmlVersion::V1 {
            text
        } else {
            decode_b64_utf8(&text)
        }
    };

    match (parent_tag, current_tag) {
        ("generator", "app") => header.generator_app = Some(decode_b64_utf8(&raw_text)),
        ("generator", "version") => header.generator_version = Some(decode_b64_utf8(&raw_text)),
        ("generator", "url") => header.generator_url = Some(decode_b64_utf8(&raw_text)),
        ("tribute", "name") => {
            let decoded = decode_b64_utf8(&raw_text);
            if !decoded.is_empty() {
                tribute_items.push(decoded);
            }
        }
        ("header", "dlcxmlversion") => header.dlc_xml_version = Some(decode_b64_utf8(&raw_text)),
        ("file", "url") => {
            let decoded = decode_field(raw_text).trim().to_owned();
            if !decoded.is_empty() {
                file.urls.push(decoded);
            }
        }
        ("file", "filename") => {
            let decoded = decode_field(raw_text).trim().to_owned();
            if decoded.is_empty() || file.urls.contains(&decoded) {
                file.filenames.push(None);
            } else {
                file.filenames.push(Some(decoded));
            }
        }
        ("file", "size") => {
            let decoded = decode_field(raw_text);
            file.sizes.push(decoded.trim().parse::<u64>().ok());
        }
        ("file", "password") => {
            for pw in parse_passwords(&decode_field(raw_text)) {
                if !file.passwords.contains(&pw) {
                    file.passwords.push(pw);
                }
            }
        }
        ("file", "comment") => {
            let decoded = decode_field(raw_text);
            if !decoded.is_empty() && !file.comments.contains(&decoded) {
                file.comments.push(decoded);
            }
        }
        _ => {}
    }
}

/// Parses decrypted `<dlc>...</dlc>` XML (v1 plaintext, v2 Base64, v3 `20_02_2008`) into
/// a `ContainerDocument` using `quick-xml` (no XXE).
pub fn parse_dlc_xml(xml: &str) -> Result<ContainerDocument, ContainerError> {
    let wrapped = extract_or_wrap_dlc_xml(xml);
    let mut reader = Reader::from_str(&wrapped);
    reader.config_mut().trim_text(false);

    let mut header = ContainerHeader::default();
    let mut tribute_items: Vec<String> = Vec::new();
    let mut packages: Vec<ContainerPackage> = Vec::new();
    let mut path: Vec<String> = Vec::new();
    let mut current_pkg: Option<ContainerPackage> = None;
    let mut file = FileAccumulator::default();
    let mut version = DlcXmlVersion::V2;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let tag = String::from_utf8_lossy(e.name().as_ref()).to_ascii_lowercase();
                if tag == "content" {
                    if !tribute_items.is_empty() {
                        header.tribute = Some(tribute_items.join(", "));
                    }
                    version = determine_version(&header);
                } else if tag == "package" && path.last().map(String::as_str) == Some("content") {
                    current_pkg = Some(parse_package_attrs(&e, version));
                } else if tag == "file" && path.last().map(String::as_str) == Some("package") {
                    file.clear();
                }
                path.push(tag);
            }
            Ok(Event::Text(e)) => {
                let raw_text = e.unescape().map_or_default(std::borrow::Cow::into_owned);
                let current_tag = path.last().map_or("", String::as_str);
                let parent_tag = path
                    .len()
                    .checked_sub(2)
                    .and_then(|idx| path.get(idx))
                    .map_or("", String::as_str);
                apply_xml_text(
                    parent_tag,
                    current_tag,
                    raw_text,
                    version,
                    &mut header,
                    &mut tribute_items,
                    &mut file,
                );
            }
            Ok(Event::End(e)) => {
                let tag = String::from_utf8_lossy(e.name().as_ref()).to_ascii_lowercase();
                if tag == "file"
                    && let Some(pkg) = current_pkg.as_mut()
                {
                    file.flush_into(pkg);
                } else if tag == "package"
                    && let Some(pkg) = current_pkg.take()
                {
                    packages.push(pkg);
                }
                path.pop();
            }
            Ok(Event::Eof) => break,
            Err(err) => return Err(ContainerError::XmlParse(err.to_string())),
            _ => {}
        }
    }

    if packages.iter().all(|pkg| pkg.links.is_empty()) {
        return Err(ContainerError::NoLinksFound);
    }

    Ok(ContainerDocument {
        kind: ContainerKind::Dlc,
        header: Some(header),
        packages,
    })
}

/// Resolves a DLC 88-byte key block against a user-configured HTTP/S key service (ADR-007).
pub async fn resolve_key_http(
    client: &reqwest::Client,
    service_url: &str,
    key_block_88: &str,
) -> Result<[u8; 16], ContainerError> {
    let parsed = Url::parse(service_url)
        .map_err(|err| ContainerError::KeyResolution(format!("invalid DLC service URL: {err}")))?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return Err(ContainerError::KeyResolution(
            "DLC service URL must use http or https".to_owned(),
        ));
    }
    let body = form_urlencoded::Serializer::new(String::new())
        .append_pair("destType", "jdtc6")
        .append_pair("srcType", "dlc")
        .append_pair("data", key_block_88)
        .finish();
    let response = client
        .post(parsed)
        .timeout(Duration::from_secs(15))
        .header(
            reqwest::header::CONTENT_TYPE,
            "application/x-www-form-urlencoded",
        )
        .body(body)
        .send()
        .await
        .map_err(|err| ContainerError::KeyResolution(format!("DLC key request failed: {err}")))?;
    let status = response.status();
    if !status.is_success() {
        return Err(ContainerError::KeyResolution(format!(
            "DLC key service returned HTTP {status}"
        )));
    }
    let text = response.text().await.map_err(|err| {
        ContainerError::KeyResolution(format!("DLC key response read error: {err}"))
    })?;
    let rc = RC_TAG_RE
        .captures(&text)
        .and_then(|caps| caps.get(1))
        .map(|m| m.as_str().trim())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            ContainerError::KeyResolution("DLC key service response missing <rc> tag".to_owned())
        })?;
    unwrap_service_key(rc)
}

/// Full offline-capable DLC container decoder (`split_dlc_envelope` → `DlcKeyResolver` →
/// `decrypt_dlc_payload` → `parse_dlc_xml`).
pub fn decode_dlc<R: DlcKeyResolver>(
    raw: &str,
    resolver: &R,
) -> Result<ContainerDocument, ContainerError> {
    let (payload_b64, key_block) = split_dlc_envelope(raw)?;
    let key = resolver.resolve_key(&key_block)?;
    let xml = decrypt_dlc_payload(&payload_b64, &key)?;
    parse_dlc_xml(&xml)
}
