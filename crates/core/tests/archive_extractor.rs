use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use fetchdeck_core::extract::detect::{ArchiveKind, ArchiveSet, group_archive_sets};
use fetchdeck_core::extract::unpack::{ExtractError, extract_set};
use zip::write::SimpleFileOptions;
use zip::{AesMode, CompressionMethod, ZipWriter};

fn temp_dir(tag: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let dir = std::env::temp_dir().join(format!("fetchdeck_unpack_{tag}_{nanos}"));
    fs::create_dir_all(&dir).expect("temp dir");
    dir
}

fn make_zip(path: &Path, entries: &[(&str, &[u8])], password: Option<&str>) {
    let mut zip = ZipWriter::new(fs::File::create(path).expect("create zip"));
    let mut opts = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    if let Some(pw) = password {
        opts = opts.with_aes_encryption(AesMode::Aes256, pw);
    }
    for (name, data) in entries {
        zip.start_file(*name, opts).expect("start file");
        zip.write_all(data).expect("write entry");
    }
    zip.finish().expect("finish zip");
}

fn set_of(paths: &[PathBuf]) -> ArchiveSet {
    let names: Vec<String> = paths.iter().map(|p| p.display().to_string()).collect();
    let refs: Vec<&str> = names.iter().map(String::as_str).collect();
    let mut sets = group_archive_sets(&refs);
    assert_eq!(sets.len(), 1, "expected one archive set");
    sets.remove(0)
}

fn read(path: PathBuf) -> String {
    fs::read_to_string(path).expect("read extracted file")
}

const TWO_FILES: &[(&str, &[u8])] = &[("a.txt", b"alpha"), ("dir/b.txt", b"bravo")];

#[test]
fn zip_extracts_into_smart_subfolder_then_skips_existing() {
    let dir = temp_dir("zip");
    let archive = dir.join("pack.zip");
    make_zip(&archive, TWO_FILES, None);
    let set = set_of(std::slice::from_ref(&archive));
    let out = dir.join("out");

    let report = extract_set(&set, &out, &[]).expect("extract");
    assert_eq!(report.dest, out.join("pack"));
    assert_eq!(report.extracted.len(), 2);
    assert_eq!(report.password, None);
    assert_eq!(read(out.join("pack/a.txt")), "alpha");
    assert_eq!(read(out.join("pack/dir/b.txt")), "bravo");
    assert!(archive.exists(), "source archive is kept");

    let again = extract_set(&set, &out, &[]).expect("re-extract");
    assert_eq!(again.extracted, Vec::<PathBuf>::new());
    assert_eq!(again.skipped.len(), 2);
}

#[test]
fn zip_slip_entry_refuses_whole_archive() {
    let dir = temp_dir("slip");
    let archive = dir.join("evil.zip");
    make_zip(
        &archive,
        &[("ok.txt", b"fine"), ("../escape.txt", b"pwn")],
        None,
    );
    let out = dir.join("out");

    let err = extract_set(&set_of(&[archive]), &out, &[]).expect_err("must refuse");
    assert!(matches!(err, ExtractError::UnsafeEntry(ref name) if name == "../escape.txt"));
    assert!(!out.exists(), "nothing written");
    assert!(!dir.join("escape.txt").exists());
}

#[test]
fn zip_password_list_is_tried_in_order() {
    let dir = temp_dir("pw");
    let archive = dir.join("locked.zip");
    make_zip(&archive, TWO_FILES, Some("secret"));
    let set = set_of(&[archive]);
    let out = dir.join("out");

    let err = extract_set(&set, &out, &["wrong".into()]).expect_err("bad password");
    assert!(matches!(err, ExtractError::WrongPassword));
    assert!(!out.exists(), "failed attempts leave nothing behind");

    let report = extract_set(&set, &out, &["wrong".into(), "secret".into()]).expect("extract");
    assert_eq!(report.password.as_deref(), Some("secret"));
    assert_eq!(read(out.join("locked/a.txt")), "alpha");
}

#[test]
fn corrupt_entry_rolls_back_files_from_this_run() {
    let dir = temp_dir("corrupt");
    let archive = dir.join("broken.zip");
    make_zip(
        &archive,
        &[("a.txt", b"first-file"), ("b.txt", b"SECOND-FILE-DATA")],
        None,
    );
    let mut bytes = fs::read(&archive).expect("read zip");
    let at = bytes
        .windows(16)
        .position(|w| w == b"SECOND-FILE-DATA")
        .expect("payload offset");
    bytes[at] ^= 0xFF;
    fs::write(&archive, bytes).expect("write corrupt zip");
    let out = dir.join("out");

    let err = extract_set(&set_of(&[archive]), &out, &[]).expect_err("crc failure");
    assert!(matches!(err, ExtractError::Decode(_)), "{err:?}");
    assert!(!out.join("broken/a.txt").exists(), "earlier file removed");
    assert!(!out.exists(), "created directories removed");
}

#[test]
fn split_and_encrypted_7z_extract() {
    let dir = temp_dir("7z");
    let src = dir.join("src");
    fs::create_dir_all(src.join("dir")).expect("src dir");
    fs::write(src.join("a.txt"), "alpha").expect("a");
    fs::write(src.join("dir/b.txt"), "bravo").expect("b");

    let whole = dir.join("whole.7z");
    sevenz_rust2::compress_to_path(&src, &whole).expect("compress");
    let bytes = fs::read(&whole).expect("read 7z");
    let third = bytes.len().div_ceil(3);
    let parts: Vec<PathBuf> = bytes
        .chunks(third)
        .enumerate()
        .map(|(i, chunk)| {
            let part = dir.join(format!("split.7z.{:03}", i + 1));
            fs::write(&part, chunk).expect("write part");
            part
        })
        .collect();
    assert_eq!(parts.len(), 3);
    let set = set_of(&parts);
    assert_eq!(set.kind, ArchiveKind::SevenZipMulti);
    let report = extract_set(&set, &dir.join("out"), &[]).expect("split extract");
    assert_eq!(read(report.dest.join("a.txt")), "alpha");
    assert_eq!(read(report.dest.join("dir/b.txt")), "bravo");

    let locked = dir.join("locked.7z");
    sevenz_rust2::compress_to_path_encrypted(&src, &locked, "pw".into()).expect("compress");
    let report = extract_set(
        &set_of(&[locked]),
        &dir.join("out2"),
        &["nope".into(), "pw".into()],
    )
    .expect("encrypted extract");
    assert_eq!(report.password.as_deref(), Some("pw"));
    assert_eq!(read(report.dest.join("a.txt")), "alpha");
}

#[test]
fn cli_backend_extracts_with_password_when_7z_present() {
    if std::process::Command::new("7z").arg("i").output().is_err() {
        eprintln!("7z not on PATH; skipping CLI backend test");
        return;
    }
    let dir = temp_dir("cli");
    let archive = dir.join("viacli.zip");
    make_zip(&archive, TWO_FILES, Some("secret"));
    // Any kind outside ZIP/7z goes to the CLI; 7z picks the format from the file itself.
    let set = ArchiveSet {
        kind: ArchiveKind::TarSingle,
        base_name: dir.join("viacli").display().to_string(),
        parts: vec![archive.display().to_string()],
        missing_parts: Vec::new(),
    };
    let out = dir.join("out");

    let report = extract_set(&set, &out, &["bad".into(), "secret".into()]).expect("cli extract");
    assert_eq!(report.password.as_deref(), Some("secret"));
    assert_eq!(report.dest, out.join("viacli"));
    assert_eq!(report.extracted.len(), 2);
    assert_eq!(read(out.join("viacli/dir/b.txt")), "bravo");

    let again = extract_set(&set, &out, &["secret".into()]).expect("cli re-extract");
    assert_eq!(again.extracted, Vec::<PathBuf>::new());
    assert_eq!(again.skipped.len(), 2);
}

#[cfg(windows)]
#[test]
fn drive_prefix_inside_path_is_unsafe() {
    use fetchdeck_core::extract::manifest::sanitize_entry_path;
    assert_eq!(sanitize_entry_path("foo/C:evil.txt"), None);
}
