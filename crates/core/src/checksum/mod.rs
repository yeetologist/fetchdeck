use std::io::{self, Read};
use std::sync::LazyLock;

use digest::Digest;
use md5::Md5;
use regex::Regex;
use serde::{Deserialize, Serialize};
use sha1::Sha1;
use sha2::{Sha224, Sha256, Sha384, Sha512};
use thiserror::Error;
use whirlpool::Whirlpool;

use crate::crypto::base64_decode_lenient;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum ChecksumError {
    #[error("checksum input is empty")]
    EmptyHash,
    #[error("unrecognized checksum algorithm or length: {0}")]
    Unrecognized(String),
    #[error("invalid checksum encoding for {kind:?}: {input}")]
    InvalidEncoding { kind: ChecksumKind, input: String },
    #[error("invalid checksum length for {kind:?}: expected {expected}, got {actual}")]
    InvalidLength {
        kind: ChecksumKind,
        expected: usize,
        actual: usize,
    },
    #[error("invalid serialized checksum string: {0}")]
    InvalidImportFormat(String),
}

/// Supported checksum algorithms in descending strength order (`HashInfo.TYPE`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum ChecksumKind {
    Sha512,
    Whirlpool,
    Sha384,
    Sha256,
    Sha224,
    Sha1,
    Md5,
    Crc32c,
    Crc32,
    None,
}

const ALL_AUTO_KINDS: [ChecksumKind; 7] = [
    ChecksumKind::Sha512,
    ChecksumKind::Sha384,
    ChecksumKind::Sha256,
    ChecksumKind::Sha224,
    ChecksumKind::Sha1,
    ChecksumKind::Md5,
    ChecksumKind::Crc32,
];

impl ChecksumKind {
    /// Expected hex character length (`HashInfo.TYPE.getSize`).
    #[must_use]
    pub const fn hex_len(self) -> usize {
        match self {
            Self::Sha512 | Self::Whirlpool => 128,
            Self::Sha384 => 96,
            Self::Sha256 => 64,
            Self::Sha224 => 56,
            Self::Sha1 => 40,
            Self::Md5 => 32,
            Self::Crc32c | Self::Crc32 => 8,
            Self::None => 0,
        }
    }

    /// Whether this algorithm participates in length-based auto-detection (`HashInfo.TYPE.isAutoMode`).
    #[must_use]
    pub const fn is_auto_mode(self) -> bool {
        !matches!(self, Self::Whirlpool | Self::Crc32c | Self::None)
    }

    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Sha512 => "SHA512",
            Self::Whirlpool => "WHIRLPOOL",
            Self::Sha384 => "SHA384",
            Self::Sha256 => "SHA256",
            Self::Sha224 => "SHA224",
            Self::Sha1 => "SHA1",
            Self::Md5 => "MD5",
            Self::Crc32c => "CRC32C",
            Self::Crc32 => "CRC32",
            Self::None => "NONE",
        }
    }

    /// Parses algorithm labels case-insensitively, ignoring hyphens (e.g. `"SHA-256"` → `Sha256`).
    #[must_use]
    pub fn from_label(label: &str) -> Option<Self> {
        let normalized: String = label
            .trim()
            .chars()
            .filter(|&c| c != '-')
            .map(|c| c.to_ascii_uppercase())
            .collect();
        match normalized.as_str() {
            "SHA512" => Some(Self::Sha512),
            "WHIRLPOOL" => Some(Self::Whirlpool),
            "SHA384" => Some(Self::Sha384),
            "SHA256" => Some(Self::Sha256),
            "SHA224" => Some(Self::Sha224),
            "SHA1" => Some(Self::Sha1),
            "MD5" => Some(Self::Md5),
            "CRC32C" => Some(Self::Crc32c),
            "CRC32" => Some(Self::Crc32),
            "NONE" => Some(Self::None),
            _ => None,
        }
    }
}

static PREFIX_RE: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r"^\s*(?:\[\s*(.*?)\s*]|(.*?)\s*:)\s*([a-fA-F0-9]+)\s*$")
        .unwrap_or_else(|_| unreachable!())
});

/// Checksum specification matching `svn_trunk/src/jd/plugins/download/HashInfo.java`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChecksumSpec {
    kind: ChecksumKind,
    hash: String,
    trustworthy: bool,
    forced: bool,
}

impl ChecksumSpec {
    /// Constructs and normalizes a `ChecksumSpec` (hex with left-zero-padding or Base64 decoding).
    pub fn new(
        raw_hash: &str,
        kind: ChecksumKind,
        trustworthy: bool,
        forced: bool,
    ) -> Result<Self, ChecksumError> {
        if kind == ChecksumKind::None {
            return Ok(Self {
                kind,
                hash: String::new(),
                trustworthy,
                forced,
            });
        }

        let trimmed = raw_hash.trim();
        if trimmed.is_empty() {
            return Err(ChecksumError::EmptyHash);
        }

        let expected_len = kind.hex_len();
        let is_hex = trimmed.len() >= 2 && trimmed.bytes().all(|b| b.is_ascii_hexdigit());
        let hex_hash = if is_hex {
            trimmed.to_ascii_lowercase()
        } else {
            let is_b64 = trimmed
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'='));
            if !is_b64 {
                return Err(ChecksumError::InvalidEncoding {
                    kind,
                    input: trimmed.to_owned(),
                });
            }
            let decoded =
                base64_decode_lenient(trimmed).map_err(|_| ChecksumError::InvalidEncoding {
                    kind,
                    input: trimmed.to_owned(),
                })?;
            let encoded_hex = hex::encode(decoded);
            if encoded_hex.len() != expected_len {
                return Err(ChecksumError::InvalidLength {
                    kind,
                    expected: expected_len,
                    actual: encoded_hex.len(),
                });
            }
            encoded_hex
        };

        if hex_hash.len() > expected_len {
            return Err(ChecksumError::InvalidLength {
                kind,
                expected: expected_len,
                actual: hex_hash.len(),
            });
        }

        let normalized = if hex_hash.len() < expected_len {
            format!("{}{hex_hash}", "0".repeat(expected_len - hex_hash.len()))
        } else {
            hex_hash
        };

        Ok(Self {
            kind,
            hash: normalized,
            trustworthy,
            forced,
        })
    }

    /// Parses a checksum string with optional `[ALGO] <hex>` / `ALGO: <hex>` prefix or auto-mode
    /// length detection (`HashInfo.parse`).
    pub fn parse(
        input: &str,
        requested_kind: Option<ChecksumKind>,
        trustworthy: bool,
        forced: bool,
    ) -> Result<Self, ChecksumError> {
        let mut kind = requested_kind;
        let mut hash_part = input.trim();

        if kind.is_none()
            && (hash_part.contains(':') || hash_part.contains(']'))
            && let Some(caps) = PREFIX_RE.captures(hash_part)
        {
            let label = caps
                .get(1)
                .or_else(|| caps.get(2))
                .map_or("", |m| m.as_str());
            let parsed_kind = ChecksumKind::from_label(label)
                .ok_or_else(|| ChecksumError::Unrecognized(label.to_owned()))?;
            kind = Some(parsed_kind);
            hash_part = caps.get(3).map_or("", |m| m.as_str());
        }

        if let Some(explicit) = kind {
            if explicit != ChecksumKind::None && hash_part.len() != explicit.hex_len() {
                return Err(ChecksumError::InvalidLength {
                    kind: explicit,
                    expected: explicit.hex_len(),
                    actual: hash_part.len(),
                });
            }
            return Self::new(hash_part, explicit, trustworthy, forced);
        }

        for candidate in ALL_AUTO_KINDS {
            if candidate.is_auto_mode() && candidate.hex_len() == hash_part.len() {
                return Self::new(hash_part, candidate, trustworthy, forced);
            }
        }

        Err(ChecksumError::Unrecognized(input.to_owned()))
    }

    #[must_use]
    pub const fn kind(&self) -> ChecksumKind {
        self.kind
    }

    #[must_use]
    pub fn hash(&self) -> &str {
        &self.hash
    }

    #[must_use]
    pub const fn is_none(&self) -> bool {
        matches!(self.kind, ChecksumKind::None)
    }

    #[must_use]
    pub const fn is_trustworthy(&self) -> bool {
        self.trustworthy
    }

    #[must_use]
    pub const fn is_forced(&self) -> bool {
        self.forced
    }

    /// Returns `true` if `self` uses a strictly stronger digest algorithm than `other`
    /// (`HashInfo.isStrongerThan`). Any spec is stronger than `None`.
    #[must_use]
    pub fn is_stronger_than(&self, other: Option<&Self>) -> bool {
        match other {
            Some(rhs) => self.kind < rhs.kind,
            None => true,
        }
    }

    /// Serializes into pipe-delimited format (`TYPE|trustworthy|forced|hash`).
    #[must_use]
    pub fn export_string(&self) -> String {
        let trust = u8::from(self.trustworthy);
        let forced = u8::from(self.forced);
        format!("{}|{trust}|{forced}|{}", self.kind.as_str(), self.hash)
    }

    /// Parses 3-part (`TYPE|trustworthy|hash`) or 4-part (`TYPE|trustworthy|forced|hash`) format.
    pub fn import_string(raw: &str) -> Result<Self, ChecksumError> {
        let parts: Vec<&str> = raw.split('|').collect();
        match parts.as_slice() {
            [kind_str, trust_str, hash_str] => {
                let kind = ChecksumKind::from_label(kind_str)
                    .ok_or_else(|| ChecksumError::InvalidImportFormat(raw.to_owned()))?;
                Self::new(hash_str, kind, *trust_str == "1", false)
            }
            [kind_str, trust_str, forced_str, hash_str] => {
                let kind = ChecksumKind::from_label(kind_str)
                    .ok_or_else(|| ChecksumError::InvalidImportFormat(raw.to_owned()))?;
                Self::new(hash_str, kind, *trust_str == "1", *forced_str == "1")
            }
            _ => Err(ChecksumError::InvalidImportFormat(raw.to_owned())),
        }
    }
}

/// Streaming hasher supporting all 9 algorithms in `ChecksumKind`.
pub enum ChecksumHasher {
    Sha512(Box<Sha512>),
    Whirlpool(Box<Whirlpool>),
    Sha384(Box<Sha384>),
    Sha256(Box<Sha256>),
    Sha224(Box<Sha224>),
    Sha1(Box<Sha1>),
    Md5(Box<Md5>),
    Crc32c(u32),
    Crc32(crc32fast::Hasher),
    None,
}

impl ChecksumHasher {
    #[must_use]
    pub fn new(kind: ChecksumKind) -> Self {
        match kind {
            ChecksumKind::Sha512 => Self::Sha512(Box::new(Sha512::new())),
            ChecksumKind::Whirlpool => Self::Whirlpool(Box::new(Whirlpool::new())),
            ChecksumKind::Sha384 => Self::Sha384(Box::new(Sha384::new())),
            ChecksumKind::Sha256 => Self::Sha256(Box::new(Sha256::new())),
            ChecksumKind::Sha224 => Self::Sha224(Box::new(Sha224::new())),
            ChecksumKind::Sha1 => Self::Sha1(Box::new(Sha1::new())),
            ChecksumKind::Md5 => Self::Md5(Box::new(Md5::new())),
            ChecksumKind::Crc32c => Self::Crc32c(0),
            ChecksumKind::Crc32 => Self::Crc32(crc32fast::Hasher::new()),
            ChecksumKind::None => Self::None,
        }
    }

    pub fn update(&mut self, data: &[u8]) {
        match self {
            Self::Sha512(h) => h.update(data),
            Self::Whirlpool(h) => h.update(data),
            Self::Sha384(h) => h.update(data),
            Self::Sha256(h) => h.update(data),
            Self::Sha224(h) => h.update(data),
            Self::Sha1(h) => h.update(data),
            Self::Md5(h) => h.update(data),
            Self::Crc32c(crc) => *crc = crc32c::crc32c_append(*crc, data),
            Self::Crc32(h) => h.update(data),
            Self::None => {}
        }
    }

    #[must_use]
    pub fn finalize(self) -> String {
        match self {
            Self::Sha512(h) => hex::encode(h.finalize()),
            Self::Whirlpool(h) => hex::encode(h.finalize()),
            Self::Sha384(h) => hex::encode(h.finalize()),
            Self::Sha256(h) => hex::encode(h.finalize()),
            Self::Sha224(h) => hex::encode(h.finalize()),
            Self::Sha1(h) => hex::encode(h.finalize()),
            Self::Md5(h) => hex::encode(h.finalize()),
            Self::Crc32c(crc) => format!("{crc:08x}"),
            Self::Crc32(h) => format!("{:08x}", h.finalize()),
            Self::None => String::new(),
        }
    }
}

/// Verification result matching `svn_trunk/src/jd/plugins/download/HashResult.java`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChecksumResult {
    pub spec: ChecksumSpec,
    pub actual_hex: String,
}

impl ChecksumResult {
    #[must_use]
    pub fn matches(&self) -> bool {
        self.spec.hash().eq_ignore_ascii_case(&self.actual_hex)
    }
}

/// Computes and verifies a checksum over an in-memory byte slice.
#[must_use]
pub fn verify_bytes(spec: ChecksumSpec, data: &[u8]) -> ChecksumResult {
    let mut hasher = ChecksumHasher::new(spec.kind());
    hasher.update(data);
    ChecksumResult {
        spec,
        actual_hex: hasher.finalize(),
    }
}

/// Computes and verifies a checksum over any streaming `Read` source.
pub fn verify_reader<R: Read>(spec: ChecksumSpec, reader: &mut R) -> io::Result<ChecksumResult> {
    let mut hasher = ChecksumHasher::new(spec.kind());
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let read = reader.read(&mut buf)?;
        if read == 0 {
            break;
        }
        hasher.update(&buf[..read]);
    }
    Ok(ChecksumResult {
        spec,
        actual_hex: hasher.finalize(),
    })
}
