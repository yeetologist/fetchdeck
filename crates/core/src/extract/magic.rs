use serde::{Deserialize, Serialize};

/// Archive binary container format identified from leading magic bytes (`FileSignatures.java`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MagicFormat {
    Rar5,
    Rar4,
    Zip,
    SevenZip,
    Gzip,
    Bzip2,
    Xz,
    Zstd,
    Tar,
    Unknown,
}

/// Detects archive format from leading file header bytes (pass at least 262 bytes to detect TAR).
#[must_use]
pub fn detect_magic(header: &[u8]) -> MagicFormat {
    if header.len() >= 8 && header[..8] == [0x52, 0x61, 0x72, 0x21, 0x1A, 0x07, 0x01, 0x00] {
        return MagicFormat::Rar5;
    }
    if header.len() >= 7 && header[..7] == [0x52, 0x61, 0x72, 0x21, 0x1A, 0x07, 0x00] {
        return MagicFormat::Rar4;
    }
    if header.len() >= 4
        && (header[..4] == [0x50, 0x4B, 0x03, 0x04]
            || header[..4] == [0x50, 0x4B, 0x05, 0x06]
            || header[..4] == [0x50, 0x4B, 0x07, 0x08])
    {
        return MagicFormat::Zip;
    }
    if header.len() >= 6 && header[..6] == [0x37, 0x7A, 0xBC, 0xAF, 0x27, 0x1C] {
        return MagicFormat::SevenZip;
    }
    if header.len() >= 6 && header[..6] == [0xFD, 0x37, 0x7A, 0x58, 0x5A, 0x00] {
        return MagicFormat::Xz;
    }
    if header.len() >= 4 && header[..4] == [0x28, 0xB5, 0x2F, 0xFD] {
        return MagicFormat::Zstd;
    }
    if header.len() >= 3 && header[..3] == [0x42, 0x5A, 0x68] {
        return MagicFormat::Bzip2;
    }
    if header.len() >= 2 && header[..2] == [0x1F, 0x8B] {
        return MagicFormat::Gzip;
    }
    if header.len() >= 262 && &header[257..262] == b"ustar" {
        return MagicFormat::Tar;
    }
    MagicFormat::Unknown
}

/// Heuristic text check matching `FileSignatures.checkTxt`: non-empty, no NUL bytes, valid UTF-8
/// without non-whitespace ASCII control characters.
#[must_use]
pub fn is_probably_text(sample: &[u8]) -> bool {
    if sample.is_empty() || sample.contains(&0) {
        return false;
    }
    let Ok(s) = std::str::from_utf8(sample) else {
        return false;
    };
    s.chars()
        .all(|c| !c.is_control() || matches!(c, '\n' | '\r' | '\t'))
}
