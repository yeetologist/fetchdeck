use std::path::Path;

use fetchdeck_core::container::{
    ContainerError, ContainerKind, ccf, detect_kind_by_extension, dlc, rsdf,
};
use fetchdeck_core::crypto::{
    base16_decode, base16_decode_strict, base64_encode, jd_aes_cbc_decrypt, jd_aes_cbc_encrypt,
    rc4_apply,
};
use serde::Deserialize;

#[derive(Debug, Deserialize)]
struct OracleVectors {
    jd_cbc_plain: String,
    jd_cbc_key_hex: String,
    jd_cbc_iv_hex: String,
    jd_cbc_cipher_hex: String,
    rc4_key_hex: String,
    rc4_plain_hex: String,
    rc4_cipher_hex: String,
    base16_input: String,
    base16_output_hex: String,
    rsdf_hex: String,
    rsdf_expected_urls: Vec<String>,
    ccf_expected_xml: String,
    ccf30_hex: String,
    ccf07_hex: String,
    ccf50_hex: String,
    dlc_plain_key: String,
    dlc_rc_b64: String,
    dlc_cbc_payload_b64: String,
    dlc_ecb_payload_b64: String,
}

fn load_vectors() -> OracleVectors {
    serde_json::from_str(include_str!("fixtures/container_vectors.json"))
        .expect("valid Java 25 oracle fixture JSON")
}

#[test]
fn java25_oracle_jdcrypt_aes_cbc_parity() {
    let v = load_vectors();
    let key: [u8; 16] = hex::decode(&v.jd_cbc_key_hex)
        .expect("valid key hex")
        .try_into()
        .expect("16-byte key");
    let iv: [u8; 16] = hex::decode(&v.jd_cbc_iv_hex)
        .expect("valid iv hex")
        .try_into()
        .expect("16-byte iv");
    let expected_cipher = hex::decode(&v.jd_cbc_cipher_hex).expect("valid cipher hex");

    let encrypted = jd_aes_cbc_encrypt(&v.jd_cbc_plain, &key, &iv);
    assert_eq!(encrypted, expected_cipher);

    let decrypted = jd_aes_cbc_decrypt(&expected_cipher, &key, &iv).expect("decrypt succeeds");
    assert_eq!(String::from_utf8(decrypted).expect("utf8"), v.jd_cbc_plain);
}

#[test]
fn java25_oracle_rc4_and_base16_parity() {
    let v = load_vectors();
    let key = hex::decode(&v.rc4_key_hex).expect("rc4 key");
    let plain = hex::decode(&v.rc4_plain_hex).expect("rc4 plain");
    let expected_cipher = hex::decode(&v.rc4_cipher_hex).expect("rc4 cipher");

    let actual_cipher = rc4_apply(&key, &plain).expect("rc4 encrypt");
    assert_eq!(actual_cipher, expected_cipher);

    let roundtrip = rc4_apply(&key, &actual_cipher).expect("rc4 decrypt");
    assert_eq!(roundtrip, plain);

    let b16_actual = base16_decode_strict(&v.base16_input).expect("base16 strict");
    let b16_expected = hex::decode(&v.base16_output_hex).expect("base16 expected");
    assert_eq!(b16_actual, b16_expected);

    // Odd-length D.java base16Decode pads with trailing '0'
    assert_eq!(base16_decode("4A5").expect("odd hex"), vec![0x4A, 0x50]);
    assert!(base16_decode_strict("4a50").is_err());
}

#[test]
fn java25_oracle_ccf_30_07_50_parity() {
    let v = load_vectors();

    let ccf30_bytes = hex::decode(&v.ccf30_hex).expect("ccf30 hex");
    assert_eq!(
        ccf::decrypt_ccf30(&ccf30_bytes).expect("ccf30 decrypt"),
        v.ccf_expected_xml
    );
    let doc30 = ccf::decode_ccf(&ccf30_bytes).expect("ccf30 decode");
    assert_eq!(doc30.kind, ContainerKind::Ccf);
    assert_eq!(
        doc30.all_urls(),
        vec![
            "https://example.com/file1.zip",
            "https://example.com/file2.zip"
        ]
    );

    let ccf07_bytes = hex::decode(&v.ccf07_hex).expect("ccf07 hex");
    let doc07 = ccf::decode_ccf(&ccf07_bytes).expect("ccf07 decode");
    assert_eq!(doc07.all_urls(), doc30.all_urls());

    let ccf50_bytes = hex::decode(&v.ccf50_hex).expect("ccf50 hex");
    let doc50 = ccf::decode_ccf(&ccf50_bytes).expect("ccf50 decode");
    assert_eq!(doc50.all_urls(), doc30.all_urls());
}

#[test]
fn java25_oracle_rsdf_multiline_iv_carry_parity() {
    let v = load_vectors();
    // Append garbage after a newline to also verify filter_rsdf stops at non-hex
    let with_trailing_noise = format!("  {}\nNOT_HEX_NOISE", v.rsdf_hex.to_lowercase());
    assert_eq!(rsdf::filter_rsdf(&with_trailing_noise), v.rsdf_hex);

    let doc = rsdf::decode_rsdf(&with_trailing_noise).expect("rsdf decode");
    assert_eq!(doc.kind, ContainerKind::Rsdf);
    let expected: Vec<&str> = v.rsdf_expected_urls.iter().map(String::as_str).collect();
    assert_eq!(doc.all_urls(), expected);
}

#[test]
fn java25_oracle_dlc_unwrap_cbc_ecb_and_v3_xml_parity() {
    let v = load_vectors();
    let expected_key: [u8; 16] = v
        .dlc_plain_key
        .as_bytes()
        .try_into()
        .expect("16-byte DLC key");

    let unwrapped = dlc::unwrap_service_key(&v.dlc_rc_b64).expect("unwrap <rc>");
    assert_eq!(unwrapped, expected_key);

    // Full envelope decode via ServiceResponseResolver (CBC NoPadding)
    let fake_key_block = "A".repeat(88);
    let cbc_envelope = format!("{}{}", v.dlc_cbc_payload_b64, fake_key_block);
    let resolver = dlc::ServiceResponseResolver(v.dlc_rc_b64.clone());
    let doc_cbc = dlc::decode_dlc(&cbc_envelope, &resolver).expect("dlc cbc decode");

    assert_eq!(doc_cbc.kind, ContainerKind::Dlc);
    let header = doc_cbc.header.as_ref().expect("dlc header");
    assert_eq!(header.generator_app.as_deref(), Some("FetchDeckTest"));
    assert_eq!(header.generator_version.as_deref(), Some("1.0"));
    assert_eq!(header.tribute.as_deref(), Some("Tester"));
    assert_eq!(header.dlc_xml_version.as_deref(), Some("20_02_2008"));

    assert_eq!(doc_cbc.packages.len(), 1);
    let pkg = &doc_cbc.packages[0];
    assert_eq!(pkg.name.as_deref(), Some("SamplePkg"));
    assert_eq!(pkg.comment.as_deref(), Some("Test comment"));
    assert_eq!(pkg.category.as_deref(), Some("archives"));
    assert_eq!(pkg.passwords, vec!["pass1", "pass2"]);
    assert_eq!(pkg.links.len(), 1);
    assert_eq!(
        pkg.links[0].url,
        "https://cdn.example.org/release.part01.rar"
    );
    assert_eq!(pkg.links[0].filename.as_deref(), Some("release.part01.rar"));
    assert_eq!(pkg.links[0].size, Some(1_048_576));

    // Legacy ECB fallback decode
    let ecb_envelope = format!("{}{}", v.dlc_ecb_payload_b64, fake_key_block);
    let doc_ecb = dlc::decode_dlc(&ecb_envelope, &dlc::PlainKeyResolver(expected_key))
        .expect("dlc legacy ecb decode");
    assert_eq!(doc_ecb, doc_cbc);

    // Rust encrypt_dlc_payload roundtrip
    let xml = dlc::decrypt_dlc_payload(&v.dlc_cbc_payload_b64, &expected_key).expect("xml");
    let re_encrypted = dlc::encrypt_dlc_payload(&xml, &expected_key).expect("encrypt");
    let re_envelope = format!("{re_encrypted}{fake_key_block}");
    let re_doc = dlc::decode_dlc(&re_envelope, &dlc::PlainKeyResolver(expected_key))
        .expect("roundtrip decode");
    assert_eq!(re_doc, doc_cbc);
}

#[test]
fn dlc_xml_v1_v2_v3_and_edge_cases() {
    // Envelope validation errors
    assert!(matches!(
        dlc::split_dlc_envelope("too_short"),
        Err(ContainerError::InvalidFormat(_))
    ));
    let invalid_chars = format!("{}***{}", "A".repeat(30), "B".repeat(88));
    assert!(matches!(
        dlc::split_dlc_envelope(&invalid_chars),
        Err(ContainerError::InvalidFormat(_))
    ));

    // Password parsing edge cases (D.java:parsePassword)
    assert_eq!(dlc::parse_passwords("   "), Vec::<String>::new());
    assert_eq!(
        dlc::parse_passwords(r#" { "alpha" , "beta" , "alpha" } "#),
        vec!["alpha", "beta"]
    );
    assert_eq!(dlc::parse_passwords("single_pw"), vec!["single_pw"]);

    // DLC v1 (plaintext, generator.app == jDownloader && version < 654.0)
    let v1_xml = format!(
        "<dlc><header><generator><app>{}</app><version>{}</version></generator></header>\
         <content><package name=\"LegacyPkg\"><file>\
         <url>https://example.org/v1.bin</url><password>pw1</password><comment>c1</comment>\
         </file></package></content></dlc>",
        base64_encode(b"jDownloader"),
        base64_encode(b"500")
    );
    let doc_v1 = dlc::parse_dlc_xml(&v1_xml).expect("v1 parse");
    assert_eq!(doc_v1.all_urls(), vec!["https://example.org/v1.bin"]);
    assert_eq!(doc_v1.packages[0].links[0].passwords, vec!["pw1"]);

    // DLC v3 omits "n.A." package name (D.java:652)
    let v3_na = format!(
        "<dlc><header><dlcxmlversion>{}</dlcxmlversion></header>\
         <content><package name=\"{}\"><file><url>{}</url></file></package></content></dlc>",
        base64_encode(b"20_02_2008"),
        base64_encode(b"n.A."),
        base64_encode(b"https://example.org/v3.bin"),
    );
    let doc_v3 = dlc::parse_dlc_xml(&v3_na).expect("v3 n.A. parse");
    assert_eq!(doc_v3.packages[0].name, None);
    assert_eq!(doc_v3.all_urls(), vec!["https://example.org/v3.bin"]);

    // Extension detection
    assert_eq!(
        detect_kind_by_extension(Path::new("test.DLC")),
        Some(ContainerKind::Dlc)
    );
    assert_eq!(
        detect_kind_by_extension(Path::new("test.ccf")),
        Some(ContainerKind::Ccf)
    );
    assert_eq!(
        detect_kind_by_extension(Path::new("test.RsDf")),
        Some(ContainerKind::Rsdf)
    );
    assert_eq!(detect_kind_by_extension(Path::new("test.txt")), None);
}
