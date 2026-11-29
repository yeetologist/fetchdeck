use std::fs;
use std::process::Command;

use fetchdeck_core::container::{ContainerDocument, ContainerKind};
use serde_json::Value;

fn cli_bin() -> &'static str {
    env!("CARGO_BIN_EXE_fetchdeck-cli")
}

#[test]
fn cli_usage_and_unsupported_extension_exit_codes() {
    let no_args = Command::new(cli_bin()).output().expect("run cli");
    assert_eq!(no_args.status.code(), Some(2));

    let bad_ext = Command::new(cli_bin())
        .args(["decode-container", "unsupported.txt"])
        .output()
        .expect("run cli");
    assert!(!bad_ext.status.success());
}

#[test]
fn cli_decodes_ccf_and_rsdf_files_to_json() {
    let fixtures: Value = serde_json::from_str(include_str!(
        "../../core/tests/fixtures/container_vectors.json"
    ))
    .expect("load fixture");

    let ccf_hex = fixtures["ccf30_hex"].as_str().expect("ccf30_hex");
    let ccf_bytes = hex::decode(ccf_hex).expect("decode ccf hex");
    let ccf_path = std::env::temp_dir().join("fetchdeck_cli_test_sample.ccf");
    fs::write(&ccf_path, &ccf_bytes).expect("write temp ccf");

    let ccf_out = Command::new(cli_bin())
        .arg("decode-container")
        .arg(&ccf_path)
        .output()
        .expect("run cli on ccf");
    let _ = fs::remove_file(&ccf_path);

    assert!(ccf_out.status.success());
    let ccf_doc: ContainerDocument =
        serde_json::from_slice(&ccf_out.stdout).expect("parse ccf json");
    assert_eq!(ccf_doc.kind, ContainerKind::Ccf);
    assert_eq!(
        ccf_doc.all_urls(),
        vec![
            "https://example.com/file1.zip",
            "https://example.com/file2.zip"
        ]
    );

    let rsdf_hex = fixtures["rsdf_hex"].as_str().expect("rsdf_hex");
    let rsdf_path = std::env::temp_dir().join("fetchdeck_cli_test_sample.rsdf");
    fs::write(&rsdf_path, rsdf_hex).expect("write temp rsdf");

    let rsdf_out = Command::new(cli_bin())
        .arg("decode-container")
        .arg(&rsdf_path)
        .output()
        .expect("run cli on rsdf");
    let _ = fs::remove_file(&rsdf_path);

    assert!(rsdf_out.status.success());
    let rsdf_doc: ContainerDocument =
        serde_json::from_slice(&rsdf_out.stdout).expect("parse rsdf json");
    assert_eq!(rsdf_doc.kind, ContainerKind::Rsdf);
    assert_eq!(
        rsdf_doc.all_urls(),
        vec![
            "https://example.org/archive.part1.rar",
            "https://example.org/archive.part2.rar"
        ]
    );
}
