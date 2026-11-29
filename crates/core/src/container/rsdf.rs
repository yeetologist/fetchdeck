use std::sync::LazyLock;

use regex::Regex;

use crate::container::{
    ContainerDocument, ContainerError, ContainerKind, ContainerLink, ContainerPackage,
};
use crate::crypto::{aes192_cfb8_decrypt, base16_decode_strict, base64_decode_lenient};

/// Unmodified 24-byte AES-192 key (`R.java:RSDF` minus `i` + `AESencrypt.KeyExpansion` plus `j` cancel out).
pub const RSDF_KEY: [u8; 24] = [
    0x8C, 0x35, 0x19, 0x2D, 0x96, 0x4D, 0xC3, 0x18, 0x2C, 0x6F, 0x84, 0xF3, 0x25, 0x22, 0x39, 0xEB,
    0x4A, 0x32, 0x0D, 0x25, 0x00, 0x00, 0x00, 0x00,
];

/// Initial 16-byte IV (`R.java:RSDFIV`).
pub const RSDF_IV: [u8; 16] = [
    0xA3, 0xD5, 0xA3, 0x3C, 0xB9, 0x5A, 0xC1, 0xF5, 0xCB, 0xDB, 0x1A, 0xD2, 0x5C, 0xB0, 0xA7, 0xAA,
];

static HTTP_URL_RE: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r#"https?://[^\s<>"']+"#).unwrap_or_else(|_| unreachable!())
});

/// Normalizes an RSDF payload by trimming, uppercasing, and keeping the leading hex prefix.
/// Trims, uppercases, and returns the leading hex prefix up to the first non-hex character (if `i > 0`).
#[must_use]
pub fn filter_rsdf(raw: &str) -> String {
    let rsdf = raw.trim().to_ascii_uppercase();
    let mut ret = String::with_capacity(rsdf.len());
    for (i, ch) in rsdf.chars().enumerate() {
        if matches!(ch, '0'..='9' | 'A'..='F') {
            ret.push(ch);
        } else if i > 0 {
            return ret;
        }
    }
    rsdf
}

/// Decodes an RSDF container string (hex → Base64 lines → AES-192-CFB8 with cross-line IV carry).
pub fn decode_rsdf(raw: &str) -> Result<ContainerDocument, ContainerError> {
    let filtered = filter_rsdf(raw);
    if filtered.is_empty() {
        return Err(ContainerError::InvalidFormat(
            "RSDF content is empty".to_owned(),
        ));
    }

    let hex_bytes = base16_decode_strict(&filtered)?;
    let input64 = String::from_utf8_lossy(&hex_bytes);

    let mut iv = RSDF_IV;
    let mut combined = String::new();
    for line in input64.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let decoded_line = base64_decode_lenient(trimmed)?;
        let decrypted = aes192_cfb8_decrypt(&decoded_line, &RSDF_KEY, &mut iv);
        let text = String::from_utf8_lossy(&decrypted)
            .replace("CCF:", " CCF: ")
            .replace("http:/", "\r\nhttp:/")
            .replace("https:/", "\r\nhttps:/");
        combined.push_str(&text);
        combined.push_str("\r\n");
    }

    let links: Vec<ContainerLink> = HTTP_URL_RE
        .find_iter(&combined)
        .map(|m| ContainerLink {
            url: m.as_str().to_owned(),
            filename: None,
            size: None,
            passwords: Vec::new(),
            comment: None,
        })
        .collect();

    if links.is_empty() {
        return Err(ContainerError::NoLinksFound);
    }

    Ok(ContainerDocument {
        kind: ContainerKind::Rsdf,
        header: None,
        packages: vec![ContainerPackage {
            name: None,
            comment: None,
            category: None,
            passwords: Vec::new(),
            links,
        }],
    })
}
