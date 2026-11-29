use aes::cipher::{
    BlockDecrypt, BlockDecryptMut, BlockEncrypt, BlockEncryptMut, KeyInit, KeyIvInit,
    block_padding::{NoPadding, Pkcs7},
    generic_array::GenericArray,
};
use aes::{Aes128, Aes192, Aes256};
use base64::Engine;
use base64::engine::general_purpose::{STANDARD, STANDARD_NO_PAD};
use thiserror::Error;

type Aes128CbcEnc = cbc::Encryptor<Aes128>;
type Aes128CbcDec = cbc::Decryptor<Aes128>;
type Aes128EcbEnc = ecb::Encryptor<Aes128>;
type Aes128EcbDec = ecb::Decryptor<Aes128>;
type Aes256CbcDec = cbc::Decryptor<Aes256>;
type Aes256CbcEnc = cbc::Encryptor<Aes256>;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum CryptoError {
    #[error("invalid hex input: {0}")]
    InvalidHex(String),
    #[error("invalid base64 input: {0}")]
    InvalidBase64(String),
    #[error("invalid block length {0}: must be a multiple of 16 bytes")]
    InvalidBlockLength(usize),
    #[error("invalid key length: cannot be empty")]
    EmptyKey,
    #[error("cipher decryption failed")]
    DecryptFailed,
}

/// Decodes hex string matching `D.java:base16Decode` (pads odd length with trailing `'0'`).
pub fn base16_decode(input: &str) -> Result<Vec<u8>, CryptoError> {
    let mut padded = input.to_owned();
    if !padded.len().is_multiple_of(2) {
        padded.push('0');
    }
    hex::decode(&padded).map_err(|err| CryptoError::InvalidHex(err.to_string()))
}

/// Strict uppercase Base16 decoder matching `jd.crypt.Base16Decoder`.
pub fn base16_decode_strict(input: &str) -> Result<Vec<u8>, CryptoError> {
    if !input
        .bytes()
        .all(|b| b.is_ascii_digit() || (b'A'..=b'F').contains(&b))
    {
        return Err(CryptoError::InvalidHex(
            "contains non-uppercase-hex characters".to_owned(),
        ));
    }
    if !input.len().is_multiple_of(2) {
        return Err(CryptoError::InvalidHex("odd hex length".to_owned()));
    }
    hex::decode(input).map_err(|err| CryptoError::InvalidHex(err.to_string()))
}

/// Lenient Base64 decoder stripping ASCII whitespace and tolerating missing `=` padding,
/// matching `jd.nutils.encoding.Base64.decode`.
pub fn base64_decode_lenient(input: &str) -> Result<Vec<u8>, CryptoError> {
    let cleaned: String = input
        .chars()
        .filter(|c| !matches!(c, ' ' | '\r' | '\n' | '\t'))
        .collect();
    if cleaned.is_empty() {
        return Ok(Vec::new());
    }
    if let Ok(bytes) = STANDARD.decode(&cleaned) {
        return Ok(bytes);
    }
    let unpadded = cleaned.trim_end_matches('=');
    STANDARD_NO_PAD
        .decode(unpadded)
        .map_err(|err| CryptoError::InvalidBase64(err.to_string()))
}

/// Standard Base64 encoding without line breaks.
#[must_use]
pub fn base64_encode(bytes: &[u8]) -> String {
    STANDARD.encode(bytes)
}

/// AES-128-CBC encryption with PKCS7 padding matching `JDCrypt.encrypt(String, byte[], byte[])`.
#[must_use]
pub fn jd_aes_cbc_encrypt(plaintext: &str, key: &[u8; 16], iv: &[u8; 16]) -> Vec<u8> {
    Aes128CbcEnc::new(key.into(), iv.into()).encrypt_padded_vec_mut::<Pkcs7>(plaintext.as_bytes())
}

/// AES-128-CBC decryption matching `JDCrypt.decrypt(byte[], byte[], byte[])`:
/// tries PKCS7 padding first, then falls back to `NoPadding` if block-aligned.
pub fn jd_aes_cbc_decrypt(
    ciphertext: &[u8],
    key: &[u8; 16],
    iv: &[u8; 16],
) -> Result<Vec<u8>, CryptoError> {
    if ciphertext.is_empty() || !ciphertext.len().is_multiple_of(16) {
        return Err(CryptoError::InvalidBlockLength(ciphertext.len()));
    }
    if let Ok(plain) =
        Aes128CbcDec::new(key.into(), iv.into()).decrypt_padded_vec_mut::<Pkcs7>(ciphertext)
    {
        return Ok(plain);
    }
    Aes128CbcDec::new(key.into(), iv.into())
        .decrypt_padded_vec_mut::<NoPadding>(ciphertext)
        .map_err(|_| CryptoError::DecryptFailed)
}

/// AES-128-CBC encryption with `NoPadding` (caller must provide a 16-byte multiple).
pub fn aes128_cbc_encrypt_nopad(
    plaintext: &[u8],
    key: &[u8; 16],
    iv: &[u8; 16],
) -> Result<Vec<u8>, CryptoError> {
    if !plaintext.len().is_multiple_of(16) {
        return Err(CryptoError::InvalidBlockLength(plaintext.len()));
    }
    Ok(Aes128CbcEnc::new(key.into(), iv.into()).encrypt_padded_vec_mut::<NoPadding>(plaintext))
}

/// AES-128-ECB decryption with `NoPadding`.
pub fn aes128_ecb_decrypt_nopad(ciphertext: &[u8], key: &[u8; 16]) -> Result<Vec<u8>, CryptoError> {
    if ciphertext.is_empty() || !ciphertext.len().is_multiple_of(16) {
        return Err(CryptoError::InvalidBlockLength(ciphertext.len()));
    }
    Aes128EcbDec::new(key.into())
        .decrypt_padded_vec_mut::<NoPadding>(ciphertext)
        .map_err(|_| CryptoError::DecryptFailed)
}

/// AES-128-ECB decryption with PKCS7 padding falling back to `NoPadding`.
pub fn aes128_ecb_decrypt_pkcs7_or_nopad(
    ciphertext: &[u8],
    key: &[u8; 16],
) -> Result<Vec<u8>, CryptoError> {
    if ciphertext.is_empty() || !ciphertext.len().is_multiple_of(16) {
        return Err(CryptoError::InvalidBlockLength(ciphertext.len()));
    }
    if let Ok(plain) = Aes128EcbDec::new(key.into()).decrypt_padded_vec_mut::<Pkcs7>(ciphertext) {
        return Ok(plain);
    }
    aes128_ecb_decrypt_nopad(ciphertext, key)
}

/// AES-128-ECB encryption with `NoPadding` (for test fixtures / key wrapping).
pub fn aes128_ecb_encrypt_nopad(plaintext: &[u8], key: &[u8; 16]) -> Result<Vec<u8>, CryptoError> {
    if !plaintext.len().is_multiple_of(16) {
        return Err(CryptoError::InvalidBlockLength(plaintext.len()));
    }
    Ok(Aes128EcbEnc::new(key.into()).encrypt_padded_vec_mut::<NoPadding>(plaintext))
}

/// AES-256-CBC decryption with `NoPadding`, dropping any trailing partial block to match
/// `BouncyCastle` `CipherInputStream(BufferedBlockCipher(CBCBlockCipher(RijndaelEngine())))`.
#[must_use]
pub fn aes256_cbc_decrypt_stream_nopad(
    ciphertext: &[u8],
    key: &[u8; 32],
    iv: &[u8; 16],
) -> Vec<u8> {
    let full_len = ciphertext.len() - (ciphertext.len() % 16);
    if full_len == 0 {
        return Vec::new();
    }
    let mut buf = ciphertext[..full_len].to_vec();
    let _ = Aes256CbcDec::new(key.into(), iv.into()).decrypt_padded_mut::<NoPadding>(&mut buf);
    buf
}

/// AES-256-CBC encryption with `NoPadding` (16-byte aligned, for test fixtures).
pub fn aes256_cbc_encrypt_nopad(
    plaintext: &[u8],
    key: &[u8; 32],
    iv: &[u8; 16],
) -> Result<Vec<u8>, CryptoError> {
    if !plaintext.len().is_multiple_of(16) {
        return Err(CryptoError::InvalidBlockLength(plaintext.len()));
    }
    Ok(Aes256CbcEnc::new(key.into(), iv.into()).encrypt_padded_vec_mut::<NoPadding>(plaintext))
}

/// AES-192-CFB8 decryption matching `R.java:178-185` + `jd.crypt.AESencrypt`.
/// Mutates `iv` in-place so multi-line RSDF streams carry state across lines.
#[must_use]
pub fn aes192_cfb8_decrypt(ciphertext: &[u8], key: &[u8; 24], iv: &mut [u8; 16]) -> Vec<u8> {
    let cipher = Aes192::new(key.into());
    let mut out = Vec::with_capacity(ciphertext.len());
    for &byte in ciphertext {
        let mut block = GenericArray::clone_from_slice(iv);
        cipher.encrypt_block(&mut block);
        out.push(byte ^ block[0]);
        iv.copy_within(1..16, 0);
        iv[15] = byte;
    }
    out
}

/// AES-192-CFB8 encryption (inverse of `aes192_cfb8_decrypt`, for roundtrip fixtures).
#[must_use]
pub fn aes192_cfb8_encrypt(plaintext: &[u8], key: &[u8; 24], iv: &mut [u8; 16]) -> Vec<u8> {
    let cipher = Aes192::new(key.into());
    let mut out = Vec::with_capacity(plaintext.len());
    for &byte in plaintext {
        let mut block = GenericArray::clone_from_slice(iv);
        cipher.encrypt_block(&mut block);
        let cipher_byte = byte ^ block[0];
        out.push(cipher_byte);
        iv.copy_within(1..16, 0);
        iv[15] = cipher_byte;
    }
    out
}

/// Single-block AES-128 decryption helper (internal sanity / parity tests).
#[must_use]
pub fn aes128_decrypt_block(block_in: &[u8; 16], key: &[u8; 16]) -> [u8; 16] {
    let cipher = Aes128::new(key.into());
    let mut block = GenericArray::clone_from_slice(block_in);
    cipher.decrypt_block(&mut block);
    let mut out = [0u8; 16];
    out.copy_from_slice(&block);
    out
}

/// Standard RC4 / ARCFOUR stream cipher matching `svn_trunk/src/jd/crypt/RC4.java`.
pub fn rc4_apply(key: &[u8], data: &[u8]) -> Result<Vec<u8>, CryptoError> {
    if key.is_empty() {
        return Err(CryptoError::EmptyKey);
    }
    let mut state = [0u8; 256];
    for (i, slot) in state.iter_mut().enumerate() {
        *slot = u8::try_from(i).unwrap_or(0);
    }

    let mut key_index = 0usize;
    let mut state_index = 0u8;
    for counter in 0..256 {
        let t = state[counter];
        state_index = state_index.wrapping_add(key[key_index]).wrapping_add(t);
        state.swap(counter, usize::from(state_index));
        key_index += 1;
        if key_index >= key.len() {
            key_index = 0;
        }
    }

    let mut x = 0u8;
    let mut y = 0u8;
    let mut out = Vec::with_capacity(data.len());
    for &byte in data {
        x = x.wrapping_add(1);
        let sx = state[usize::from(x)];
        y = y.wrapping_add(sx);
        let sy = state[usize::from(y)];
        state[usize::from(y)] = sx;
        state[usize::from(x)] = sy;
        let ks = state[usize::from(sx.wrapping_add(sy))];
        out.push(byte ^ ks);
    }
    Ok(out)
}
