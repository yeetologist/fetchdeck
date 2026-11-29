use std::sync::LazyLock;

use regex::Regex;

use crate::container::{
    ContainerDocument, ContainerError, ContainerKind, ContainerLink, ContainerPackage,
};
use crate::crypto::aes256_cbc_decrypt_stream_nopad;

const CCF0710_KEYS: [([u8; 32], [u8; 16]); 3] = [
    (
        [
            0x02, 0x69, 0x00, 0xE9, 0x77, 0xC6, 0x40, 0x24, 0x42, 0xB6, 0x61, 0x32, 0x9C, 0xFE,
            0x62, 0xD6, 0xED, 0x21, 0xBD, 0xEB, 0x0C, 0xD6, 0x32, 0x13, 0x18, 0xA8, 0xED, 0xC7,
            0xBC, 0x5A, 0x6C, 0x86,
        ],
        [
            0x8C, 0xE1, 0x17, 0x3E, 0xBA, 0xD7, 0x6E, 0x08, 0x58, 0x4B, 0x94, 0x57, 0x39, 0x26,
            0x23, 0x1E,
        ],
    ),
    (
        [
            0x17, 0x1B, 0xF8, 0xE3, 0x4C, 0x3D, 0x0C, 0x0C, 0x26, 0x93, 0xFD, 0xD2, 0xB0, 0x80,
            0x42, 0x3A, 0x5B, 0x98, 0xF4, 0xD0, 0x28, 0xA0, 0xAF, 0x4D, 0x82, 0xA3, 0x85, 0xD8,
            0x37, 0xA8, 0xF9, 0x5F,
        ],
        [
            0x9F, 0xE9, 0x5F, 0xFF, 0x7C, 0xA4, 0xFC, 0x0F, 0xCE, 0xF2, 0x5E, 0x4F, 0x74, 0x44,
            0xAE, 0x67,
        ],
    ),
    (
        [
            0x5F, 0x67, 0x9C, 0x00, 0x54, 0x87, 0x37, 0xE1, 0x20, 0xE6, 0x51, 0x8A, 0x98, 0x1B,
            0xD0, 0xBA, 0x11, 0xAF, 0x5C, 0x71, 0x9E, 0x97, 0x50, 0x29, 0x83, 0xAD, 0x6A, 0xA3,
            0x8E, 0xD7, 0x21, 0xC3,
        ],
        [
            0xE3, 0xD1, 0x53, 0xAD, 0x60, 0x9E, 0xF7, 0x35, 0x8D, 0x66, 0x68, 0x41, 0x80, 0xC7,
            0x33, 0x1A,
        ],
    ),
];

const CCF50_KEYS: [([u8; 32], [u8; 16]); 2] = [
    (
        [
            0x64, 0xE9, 0xE1, 0x43, 0xCE, 0x46, 0x34, 0xDA, 0x5C, 0xD9, 0x9B, 0x0C, 0xBF, 0xA3,
            0x00, 0x2A, 0x9A, 0x37, 0x65, 0xE1, 0x0C, 0xB1, 0x9C, 0xFF, 0x90, 0x6D, 0xB6, 0xA6,
            0x8F, 0x95, 0xB3, 0x98,
        ],
        [
            0xE0, 0xFE, 0xAB, 0xE3, 0xF4, 0xB1, 0x3E, 0x6F, 0x05, 0xF4, 0xA5, 0xA3, 0x5B, 0x7F,
            0xBD, 0xC8,
        ],
    ),
    (
        [
            0xFF, 0xC9, 0x12, 0x2B, 0x34, 0xFA, 0xE1, 0x04, 0x30, 0x87, 0xDC, 0xA5, 0xFA, 0xAA,
            0xAB, 0x10, 0x94, 0x14, 0x04, 0x9A, 0x6A, 0xD2, 0xF9, 0xF1, 0x61, 0xC7, 0x57, 0x6B,
            0xE4, 0x64, 0xE4, 0x8A,
        ],
        [
            0xB5, 0x06, 0xB6, 0x39, 0x98, 0x4C, 0x92, 0x85, 0xAD, 0xFA, 0xC5, 0xB4, 0x2B, 0xAE,
            0x6F, 0x47,
        ],
    ),
];

static URL_TAG_RE: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r"(?s)<url>(.*?)</url>").unwrap_or_else(|_| unreachable!())
});

fn byte_box(buf: &[u8; 64]) -> [u8; 64] {
    let mut ret = [0u8; 64];
    for i in 0..8 {
        for j in 0..8 {
            ret[i * 8 + j] = buf[j * 8 + i];
        }
    }
    ret
}

fn bit_box(buf: [u8; 8]) -> [u8; 8] {
    const MASK: [u8; 8] = [1, 2, 4, 8, 16, 32, 64, 128];
    let mut ret = [0u8; 8];
    for i in 0..8 {
        for j in 0..8 {
            if (buf[i] & MASK[j]) != 0 {
                ret[j] |= MASK[i];
            }
        }
    }
    ret
}

fn rotate_left_32(val: u32, steps: u32) -> u32 {
    if steps == 0 {
        val
    } else {
        val.rotate_left(steps)
    }
}

fn rotate_right_32(val: u32, steps: u32) -> u32 {
    if steps == 0 {
        val
    } else {
        val.rotate_right(steps)
    }
}

/// Decrypts a CCF 3.0 binary payload matching `svn_trunk/src/org/jdownloader/container/C.java:decryptCCF30`.
pub fn decrypt_ccf30(ccf_bytes: &[u8]) -> Result<String, ContainerError> {
    if ccf_bytes.len() < 11 || &ccf_bytes[..6] != b"CCF3.0" {
        return Err(ContainerError::InvalidFormat(
            "missing CCF3.0 header".to_owned(),
        ));
    }
    let payload_len = ccf_bytes.len() - 11;
    if payload_len == 0 || !payload_len.is_multiple_of(64) {
        return Err(ContainerError::InvalidFormat(format!(
            "invalid CCF3.0 payload length: {payload_len}"
        )));
    }

    let mut key = u32::from_le_bytes([ccf_bytes[6], ccf_bytes[7], ccf_bytes[8], ccf_bytes[9]]);
    let padding_i32 = 64_i32 - i32::from(ccf_bytes[10].cast_signed());
    let padding = usize::try_from(padding_i32).map_err(|_| {
        ContainerError::InvalidFormat(format!("invalid CCF3.0 padding: {padding_i32}"))
    })?;
    if padding > payload_len {
        return Err(ContainerError::InvalidFormat(format!(
            "CCF3.0 padding ({padding}) exceeds payload length ({payload_len})"
        )));
    }

    let mut result = vec![0u8; payload_len];
    let (chunks, _) = ccf_bytes[11..].as_chunks::<64>();
    for (block_idx, chunk) in chunks.iter().enumerate() {
        let mut buf = *chunk;

        for index in 0..64 {
            if (key & 1) != 0 {
                key = rotate_right_32(key, (key & 0xFF) % 12);
            } else {
                key = rotate_left_32(key, (key & 0xFF) % 9);
            }
            buf[index] ^= u8::try_from(key & 0xFF).unwrap_or(0);
            buf = byte_box(&buf);
        }

        for n in 0..8 {
            let mut tmp = [0u8; 8];
            tmp.copy_from_slice(&buf[n * 8..(n + 1) * 8]);
            for m in 0..8 {
                tmp[m] ^= u8::try_from(key & 0xFF).unwrap_or(0);
                tmp = bit_box(tmp);
                if (key & 1) != 0 {
                    key = rotate_right_32(key, key & 0x0C);
                } else {
                    key = rotate_left_32(key, key & 0x09);
                }
            }
            buf[n * 8..(n + 1) * 8].copy_from_slice(&tmp);
        }

        let offset = block_idx * 64;
        result[offset..offset + 64].copy_from_slice(&buf);
    }

    let final_len = payload_len - padding;
    Ok(String::from_utf8_lossy(&result[..final_len]).into_owned())
}

/// Decrypts a CCF 0.7–1.0 payload with a specific key/IV pair (`C.java:decryptCCF07_10`).
#[must_use]
pub fn decrypt_ccf07_10(ccf_bytes: &[u8], key: &[u8; 32], iv: &[u8; 16]) -> String {
    let decrypted = aes256_cbc_decrypt_stream_nopad(ccf_bytes, key, iv);
    String::from_utf8_lossy(&decrypted).into_owned()
}

/// Decrypts a CCF 5.0 payload using triple-layered AES-256-CBC (`C.java:decryptCCF5`).
#[must_use]
pub fn decrypt_ccf50(ccf_bytes: &[u8]) -> String {
    let (k0, iv0) = &CCF50_KEYS[0];
    let (k1, iv1) = &CCF50_KEYS[1];
    let stage1 = aes256_cbc_decrypt_stream_nopad(ccf_bytes, k0, iv0);
    let stage2 = aes256_cbc_decrypt_stream_nopad(&stage1, k1, iv1);
    let stage3 = aes256_cbc_decrypt_stream_nopad(&stage2, k0, iv0);
    String::from_utf8_lossy(&stage3).into_owned()
}

/// Decodes a CCF (0.7–1.0, 3.0, or 5.0) binary container into a `ContainerDocument`.
pub fn decode_ccf(ccf_bytes: &[u8]) -> Result<ContainerDocument, ContainerError> {
    if ccf_bytes.len() < 6 {
        return Err(ContainerError::InvalidFormat(
            "CCF container is too short".to_owned(),
        ));
    }

    let ccf_content = if &ccf_bytes[..6] == b"CCF3.0" {
        let candidate = decrypt_ccf30(ccf_bytes)?;
        candidate.contains("CryptLoad").then_some(candidate)
    } else {
        let mut matched = None;
        for (key, iv) in &CCF0710_KEYS {
            let candidate = decrypt_ccf07_10(ccf_bytes, key, iv);
            if candidate.contains("CryptLoad") {
                matched = Some(candidate);
                break;
            }
        }
        if matched.is_none() {
            let candidate = decrypt_ccf50(ccf_bytes);
            if candidate.contains("CryptLoad") {
                matched = Some(candidate);
            }
        }
        matched
    };

    let Some(content) = ccf_content else {
        return Err(ContainerError::InvalidFormat(
            "CCF decryption did not yield valid CryptLoad XML".to_owned(),
        ));
    };

    let links: Vec<ContainerLink> = URL_TAG_RE
        .captures_iter(&content)
        .filter_map(|cap| cap.get(1).map(|m| m.as_str().trim()))
        .filter(|url| !url.is_empty())
        .map(|url| ContainerLink {
            url: url.to_owned(),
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
        kind: ContainerKind::Ccf,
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

/// Exposed CCF 0.7–1.0 key table for deterministic fixture generation/tests.
#[must_use]
pub const fn ccf0710_keys() -> &'static [([u8; 32], [u8; 16]); 3] {
    &CCF0710_KEYS
}

/// Exposed CCF 5.0 key table for deterministic fixture generation/tests.
#[must_use]
pub const fn ccf50_keys() -> &'static [([u8; 32], [u8; 16]); 2] {
    &CCF50_KEYS
}
