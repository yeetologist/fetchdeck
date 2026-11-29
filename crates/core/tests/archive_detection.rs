use std::path::PathBuf;

use fetchdeck_core::extract::detect::{
    ArchiveKind, SplitKind, detect_archive, detect_split, group_archive_sets,
};
use fetchdeck_core::extract::magic::{MagicFormat, detect_magic, is_probably_text};
use fetchdeck_core::extract::manifest::{ArchiveManifest, sanitize_entry_path};
use serde::Deserialize;

#[derive(Debug, Deserialize)]
struct ContentOracle {
    #[serde(rename = "total_file_count")]
    file_count: usize,
    #[serde(rename = "total_folder_count")]
    folder_count: usize,
    #[serde(rename = "total_size")]
    size: u64,
}

#[test]
fn java25_oracle_content_view_manifest_parity() {
    let oracle: ContentOracle =
        serde_json::from_str(include_str!("fixtures/archive_content_vectors.json"))
            .expect("valid Java 25 ContentView fixture");

    let mut manifest = ArchiveManifest::new();
    manifest.add_entry("release", true, None);
    manifest.add_entry("release", true, None); // duplicate dir ignored
    manifest.add_entry("release/docs/readme.txt", false, Some(1024));
    manifest.add_entry("release/docs/changelog.md", false, Some(2048));
    manifest.add_entry("release/bin/app.exe", false, Some(50_000));
    manifest.add_entry("release/empty_dir", true, None);

    assert_eq!(manifest.total_file_count(), oracle.file_count);
    assert_eq!(manifest.total_folder_count(), oracle.folder_count);
    assert_eq!(manifest.total_size(), oracle.size);
    // Single top-level directory (`release/`) -> no extra smart subfolder needed
    assert!(!manifest.needs_smart_subfolder());

    // Multiple top-level files -> smart subfolder needed
    let mut flat = ArchiveManifest::new();
    flat.add_entry("a.txt", false, Some(10));
    flat.add_entry("b.txt", false, Some(20));
    assert!(flat.needs_smart_subfolder());

    // Single top-level file -> smart subfolder needed
    let mut single_file = ArchiveManifest::new();
    single_file.add_entry("solo.bin", false, Some(100));
    assert!(single_file.needs_smart_subfolder());

    // Empty manifest -> false
    assert!(!ArchiveManifest::new().needs_smart_subfolder());
}

#[test]
fn zip_slip_path_sanitization() {
    assert_eq!(
        sanitize_entry_path("release/docs/readme.txt"),
        Some(PathBuf::from("release/docs/readme.txt"))
    );
    assert_eq!(
        sanitize_entry_path("./nested\\file.bin"),
        Some(PathBuf::from("nested/file.bin"))
    );

    assert_eq!(sanitize_entry_path("../evil.sh"), None);
    assert_eq!(sanitize_entry_path("dir/../../escape.exe"), None);
    assert_eq!(sanitize_entry_path("/etc/passwd"), None);
    assert_eq!(sanitize_entry_path(r"\Windows\System32\cmd.exe"), None);
    assert_eq!(sanitize_entry_path(r"C:\Users\victim\run.bat"), None);
    assert_eq!(sanitize_entry_path("bad\0name.txt"), None);
    assert_eq!(sanitize_entry_path(""), None);
}

#[test]
fn magic_byte_archive_and_text_detection() {
    assert_eq!(
        detect_magic(&[0x52, 0x61, 0x72, 0x21, 0x1A, 0x07, 0x01, 0x00]),
        MagicFormat::Rar5
    );
    assert_eq!(
        detect_magic(&[0x52, 0x61, 0x72, 0x21, 0x1A, 0x07, 0x00, 0xFF]),
        MagicFormat::Rar4
    );
    assert_eq!(detect_magic(&[0x50, 0x4B, 0x03, 0x04]), MagicFormat::Zip);
    assert_eq!(detect_magic(&[0x50, 0x4B, 0x05, 0x06]), MagicFormat::Zip);
    assert_eq!(
        detect_magic(&[0x37, 0x7A, 0xBC, 0xAF, 0x27, 0x1C]),
        MagicFormat::SevenZip
    );
    assert_eq!(detect_magic(&[0x1F, 0x8B, 0x08]), MagicFormat::Gzip);
    assert_eq!(detect_magic(b"BZh91AY"), MagicFormat::Bzip2);
    assert_eq!(
        detect_magic(&[0xFD, 0x37, 0x7A, 0x58, 0x5A, 0x00]),
        MagicFormat::Xz
    );
    assert_eq!(detect_magic(&[0x28, 0xB5, 0x2F, 0xFD]), MagicFormat::Zstd);

    let mut tar_header = vec![0u8; 265];
    tar_header[257..262].copy_from_slice(b"ustar");
    assert_eq!(detect_magic(&tar_header), MagicFormat::Tar);

    assert_eq!(detect_magic(b"plain text"), MagicFormat::Unknown);
    assert!(is_probably_text(b"Hello\r\nWorld\t!"));
    assert!(!is_probably_text(&[0x50, 0x4B, 0x03, 0x04, 0x00]));
}

#[test]
fn archive_and_split_detection_precedence() {
    let rar_multi = detect_archive("Release.part01.rar").expect("rar multi");
    assert_eq!(rar_multi.kind, ArchiveKind::RarMulti);
    assert_eq!(rar_multi.base_name, "Release");
    assert_eq!(rar_multi.part_index, Some(1));
    assert!(rar_multi.is_multipart);

    let rar_multi2 = detect_archive("Release.001.rar").expect("rar multi2");
    assert_eq!(rar_multi2.kind, ArchiveKind::RarMulti2);
    assert_eq!(rar_multi2.part_index, Some(1));

    let rar_single = detect_archive("Single.rar").expect("rar single");
    assert_eq!(rar_single.kind, ArchiveKind::RarSingle);
    assert!(!rar_single.is_multipart);

    let sevenz = detect_archive("Data.7z.001").expect("7z multi");
    assert_eq!(sevenz.kind, ArchiveKind::SevenZipMulti);
    assert_eq!(sevenz.part_index, Some(1));

    let zip_multi = detect_archive("Data.zip.002").expect("zip multi");
    assert_eq!(zip_multi.kind, ArchiveKind::ZipMulti);
    assert_eq!(zip_multi.part_index, Some(2));

    let zip_z01 = detect_archive("Data.z01").expect("zip multi2");
    assert_eq!(zip_z01.kind, ArchiveKind::ZipMulti2);

    assert_eq!(
        detect_split("Movie.001.xtm").map(|s| s.kind),
        Some(SplitKind::XtreamSplit)
    );
    assert_eq!(
        detect_split("Movie.mkv.001").map(|s| s.kind),
        Some(SplitKind::HjSplit)
    );
    assert_eq!(
        detect_split("dump.tar.aa").map(|s| s.kind),
        Some(SplitKind::UnixSplit)
    );
    assert_eq!(
        detect_split("file.bin.0").map(|s| s.kind),
        Some(SplitKind::HachaSplit)
    );
}

#[test]
fn multipart_archive_grouping_and_missing_part_calculation() {
    let files = [
        // Incomplete RAR multi (missing part02)
        "Alpha.part01.rar",
        "Alpha.part03.rar",
        // Incomplete old-style RAR (missing Beta.rar and Beta.r01)
        "Beta.r00",
        "Beta.r02",
        // Complete 7z multi
        "Gamma.7z.001",
        "Gamma.7z.002",
        // Incomplete ZipMulti2 (missing Delta.zip)
        "Delta.z01",
        "Delta.z02",
        // Non-archive ignored
        "readme.txt",
    ];

    let sets = group_archive_sets(&files);
    assert_eq!(sets.len(), 4);

    let alpha = sets
        .iter()
        .find(|s| s.base_name == "Alpha")
        .expect("Alpha set");
    assert_eq!(alpha.kind, ArchiveKind::RarMulti);
    assert!(!alpha.is_complete());
    assert_eq!(alpha.missing_parts, vec!["Alpha.part02.rar"]);

    let beta = sets
        .iter()
        .find(|s| s.base_name == "Beta")
        .expect("Beta set");
    assert_eq!(beta.kind, ArchiveKind::RarMultiOld);
    assert_eq!(beta.missing_parts, vec!["Beta.rar", "Beta.r01"]);

    let gamma = sets
        .iter()
        .find(|s| s.base_name == "Gamma")
        .expect("Gamma set");
    assert_eq!(gamma.kind, ArchiveKind::SevenZipMulti);
    assert!(gamma.is_complete());

    let delta = sets
        .iter()
        .find(|s| s.base_name == "Delta")
        .expect("Delta set");
    assert_eq!(delta.kind, ArchiveKind::ZipMulti2);
    assert_eq!(delta.missing_parts, vec!["Delta.zip"]);
}
