//! Post-download archive extraction: ZIP / 7z in pure Rust, RAR (and other formats) via 7-Zip.

use std::ffi::OsString;
use std::fs::{self, File, OpenOptions};
use std::io::{self, BufReader, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::{Deserialize, Serialize};
use sevenz_rust2::{ArchiveEntry, ArchiveReader, EntryDecision, Password};
use thiserror::Error;
use zip::result::ZipError;

use super::detect::{ArchiveKind, ArchiveSet};
use super::manifest::{ArchiveManifest, sanitize_entry_path};

#[derive(Debug, Error)]
pub enum ExtractError {
    #[error("archive set is incomplete, missing: {0:?}")]
    Incomplete(Vec<String>),
    #[error("i/o error: {0}")]
    Io(#[from] io::Error),
    #[error("corrupt archive data: {0}")]
    Decode(io::Error),
    #[error("zip error: {0}")]
    Zip(#[from] ZipError),
    #[error("7z error: {0}")]
    SevenZ(#[from] sevenz_rust2::Error),
    #[error("no candidate password opens the archive")]
    WrongPassword,
    #[error("unsafe archive entry path: {0}")]
    UnsafeEntry(String),
    #[error("7-Zip (`7z`) is not on PATH; install it to extract RAR and other formats")]
    NoRarBackend,
    #[error("{tool} exited with {code:?}: {stderr}")]
    Cli {
        tool: &'static str,
        code: Option<i32>,
        stderr: String,
    },
}

/// Outcome of one successful archive-set extraction.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExtractReport {
    /// Directory the entries were written into (smart subfolder when one was needed).
    pub dest: PathBuf,
    pub extracted: Vec<PathBuf>,
    /// Entries left alone: target already existed, or a link / special file.
    pub skipped: Vec<PathBuf>,
    /// The candidate password that opened the archive (`None` = no password needed).
    pub password: Option<String>,
}

/// Extracts `set` (whose `parts` are file paths) under `dest`, trying no password first and
/// then each of `passwords` in order. Source archives are never modified or deleted.
pub fn extract_set(
    set: &ArchiveSet,
    dest: &Path,
    passwords: &[String],
) -> Result<ExtractReport, ExtractError> {
    extract_set_with_subfolder(set, dest, passwords, true)
}

/// Same as [`extract_set`], with `smart_subfolder = false` extracting directly into `dest`.
pub fn extract_set_with_subfolder(
    set: &ArchiveSet,
    dest: &Path,
    passwords: &[String],
    smart_subfolder: bool,
) -> Result<ExtractReport, ExtractError> {
    if !set.is_complete() {
        return Err(ExtractError::Incomplete(set.missing_parts.clone()));
    }
    let parts: Vec<&Path> = set.parts.iter().map(Path::new).collect();
    let backend = match set.kind {
        ArchiveKind::ZipSingle | ArchiveKind::ZipMulti => Backend::Zip,
        ArchiveKind::SevenZipSingle | ArchiveKind::SevenZipMulti => Backend::SevenZ,
        _ if has_7z() => Backend::Cli,
        _ => return Err(ExtractError::NoRarBackend),
    };
    for password in std::iter::once(None).chain(passwords.iter().map(|p| Some(p.as_str()))) {
        let mut sink = Sink::new(smart_subfolder);
        let result = match backend {
            Backend::Zip => extract_zip(&parts, password, dest, &set.base_name, &mut sink),
            Backend::SevenZ => extract_7z(&parts, password, dest, &set.base_name, &mut sink),
            Backend::Cli => {
                let main = main_part(set).ok_or_else(|| ExtractError::Incomplete(Vec::new()))?;
                extract_cli(main, password, dest, &set.base_name, &mut sink)
            }
        };
        match result {
            Ok(()) => {
                return Ok(ExtractReport {
                    dest: sink.root,
                    extracted: sink.created,
                    skipped: sink.skipped,
                    password: password.map(str::to_owned),
                });
            }
            Err(err) => {
                sink.rollback();
                match err {
                    // Corrupt data under a guessed password usually means the guess was wrong.
                    ExtractError::WrongPassword => {}
                    ExtractError::Decode(_) if password.is_some() => {}
                    err => return Err(err),
                }
            }
        }
    }
    Err(ExtractError::WrongPassword)
}

#[derive(Clone, Copy)]
enum Backend {
    Zip,
    SevenZ,
    Cli,
}

struct Entry {
    name: String,
    is_dir: bool,
    /// Symlink, hardlink or other special file: never materialized.
    is_link: bool,
    size: Option<u64>,
}

/// Tracks what one extraction attempt wrote so a failed attempt can be undone.
struct Sink {
    smart_subfolder: bool,
    root: PathBuf,
    created: Vec<PathBuf>,
    created_dirs: Vec<PathBuf>,
    skipped: Vec<PathBuf>,
}

impl Sink {
    fn new(smart_subfolder: bool) -> Self {
        Self {
            smart_subfolder,
            root: PathBuf::new(),
            created: Vec::new(),
            created_dirs: Vec::new(),
            skipped: Vec::new(),
        }
    }

    /// Refuses the whole archive on any unsafe entry, then picks the (smart subfolder) root.
    fn plan(
        &mut self,
        entries: &[Entry],
        dest: &Path,
        base_name: &str,
    ) -> Result<(), ExtractError> {
        let links: Vec<PathBuf> = entries
            .iter()
            .filter(|e| e.is_link)
            .filter_map(|e| sanitize_entry_path(&e.name))
            .collect();
        let mut manifest = ArchiveManifest::new();
        for e in entries {
            let path = sanitize_entry_path(&e.name)
                .ok_or_else(|| ExtractError::UnsafeEntry(e.name.clone()))?;
            // An entry below a link entry would be written through that link.
            if links.iter().any(|l| path != *l && path.starts_with(l)) {
                return Err(ExtractError::UnsafeEntry(e.name.clone()));
            }
            manifest.add_entry(&e.name, e.is_dir, e.size);
        }
        self.root = match Path::new(base_name).file_name() {
            Some(name) if self.smart_subfolder && manifest.needs_smart_subfolder() => {
                dest.join(name)
            }
            _ => dest.to_path_buf(),
        };
        Ok(())
    }

    fn mkdirs(&mut self, dir: &Path) -> io::Result<()> {
        let missing: Vec<PathBuf> = dir
            .ancestors()
            .filter(|d| !d.as_os_str().is_empty())
            .take_while(|d| !d.exists())
            .map(Path::to_path_buf)
            .collect();
        fs::create_dir_all(dir)?;
        self.created_dirs.extend(missing.into_iter().rev());
        Ok(())
    }

    fn put(&mut self, entry: &Entry, reader: &mut dyn Read) -> Result<(), ExtractError> {
        let rel = sanitize_entry_path(&entry.name)
            .ok_or_else(|| ExtractError::UnsafeEntry(entry.name.clone()))?;
        let path = self.root.join(rel);
        if entry.is_link {
            self.skipped.push(path);
            return Ok(());
        }
        if entry.is_dir {
            return Ok(self.mkdirs(&path)?);
        }
        if let Some(parent) = path.parent() {
            self.mkdirs(parent)?;
        }
        let mut file = match OpenOptions::new().write(true).create_new(true).open(&path) {
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
                self.skipped.push(path);
                return Ok(());
            }
            other => other?,
        };
        self.created.push(path);
        let mut buf = vec![0u8; 64 * 1024];
        loop {
            let n = reader.read(&mut buf).map_err(ExtractError::Decode)?;
            if n == 0 {
                return Ok(());
            }
            file.write_all(&buf[..n])?;
        }
    }

    /// Best-effort removal of everything this attempt created (pre-existing files are untouched).
    fn rollback(&mut self) {
        for file in self.created.drain(..) {
            let _ = fs::remove_file(file);
        }
        for dir in self.created_dirs.drain(..).rev() {
            let _ = fs::remove_dir(dir);
        }
        self.skipped.clear();
    }
}

/// Presents ordered split volumes (`.001`, `.002`, ...) as one seekable stream.
struct Volumes {
    files: Vec<File>,
    ends: Vec<u64>,
    pos: u64,
}

impl Volumes {
    fn open(parts: &[&Path]) -> io::Result<Self> {
        let (mut files, mut ends, mut total) = (Vec::new(), Vec::new(), 0u64);
        for part in parts {
            let file = File::open(part)?;
            total += file.metadata()?.len();
            files.push(file);
            ends.push(total);
        }
        Ok(Self {
            files,
            ends,
            pos: 0,
        })
    }
}

impl Read for Volumes {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let idx = self.ends.partition_point(|&end| end <= self.pos);
        let (Some(&end), Some(file)) = (self.ends.get(idx), self.files.get_mut(idx)) else {
            return Ok(0);
        };
        let start = idx.checked_sub(1).map_or(0, |prev| self.ends[prev]);
        file.seek(SeekFrom::Start(self.pos - start))?;
        let max = usize::try_from(end - self.pos).map_or(buf.len(), |left| left.min(buf.len()));
        let n = file.read(&mut buf[..max])?;
        self.pos += n as u64;
        Ok(n)
    }
}

impl Seek for Volumes {
    fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
        let total = self.ends.last().copied().unwrap_or(0);
        let next = match to {
            SeekFrom::Start(n) => Some(n),
            SeekFrom::End(d) => total.checked_add_signed(d),
            SeekFrom::Current(d) => self.pos.checked_add_signed(d),
        };
        self.pos =
            next.ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "seek before start"))?;
        Ok(self.pos)
    }
}

fn extract_zip(
    parts: &[&Path],
    password: Option<&str>,
    dest: &Path,
    base_name: &str,
    sink: &mut Sink,
) -> Result<(), ExtractError> {
    let mut zip = zip::ZipArchive::new(BufReader::new(Volumes::open(parts)?))?;
    let mut entries = Vec::with_capacity(zip.len());
    for i in 0..zip.len() {
        let file = zip.by_index_raw(i)?;
        entries.push(Entry {
            name: file.name()?.into_owned(),
            is_dir: file.is_dir(),
            is_link: file.is_symlink(),
            size: Some(file.size()),
        });
    }
    sink.plan(&entries, dest, base_name)?;
    for (i, entry) in entries.iter().enumerate() {
        let opened = match password {
            Some(pw) => zip.by_index_decrypt(i, pw.as_bytes()),
            None => zip.by_index(i),
        };
        let mut file = opened.map_err(|e| match e {
            ZipError::InvalidPassword
            | ZipError::UnsupportedArchive(ZipError::PASSWORD_REQUIRED) => {
                ExtractError::WrongPassword
            }
            e => e.into(),
        })?;
        sink.put(entry, &mut file)?;
    }
    Ok(())
}

fn sevenz_entry(f: &ArchiveEntry) -> Entry {
    let attrs = f.windows_attributes;
    // High 16 bits carry the unix mode when bit 0x8000 is set; 0x400 = Windows reparse point.
    let unix_special =
        attrs & 0x8000 != 0 && !matches!((attrs >> 16) & 0o170_000, 0 | 0o100_000 | 0o040_000);
    Entry {
        name: f.name.clone(),
        is_dir: f.is_directory,
        is_link: f.has_windows_attributes && (unix_special || attrs & 0x400 != 0),
        size: Some(f.size),
    }
}

fn sevenz_err(e: sevenz_rust2::Error) -> ExtractError {
    match e {
        sevenz_rust2::Error::PasswordRequired | sevenz_rust2::Error::MaybeBadPassword(_) => {
            ExtractError::WrongPassword
        }
        e => e.into(),
    }
}

fn extract_7z(
    parts: &[&Path],
    password: Option<&str>,
    dest: &Path,
    base_name: &str,
    sink: &mut Sink,
) -> Result<(), ExtractError> {
    let pw = password.map_or_else(Password::empty, Password::new);
    let mut reader =
        ArchiveReader::new(BufReader::new(Volumes::open(parts)?), pw).map_err(sevenz_err)?;
    let entries: Vec<Entry> = reader
        .archive()
        .files
        .iter()
        .filter(|f| !f.is_anti_item)
        .map(sevenz_entry)
        .collect();
    sink.plan(&entries, dest, base_name)?;
    let mut failure = None;
    let result = reader.for_each_entries_with_decision(|f, data| {
        if f.is_anti_item {
            return Ok(EntryDecision::Continue);
        }
        match sink.put(&sevenz_entry(f), data) {
            Ok(()) => Ok(EntryDecision::Continue),
            Err(err) => {
                failure = Some(err);
                Ok(EntryDecision::Stop)
            }
        }
    });
    if let Some(err) = failure {
        return Err(err);
    }
    result.map_err(sevenz_err)
}

/// RAR, old-style spanned zips and every other format go through 7-Zip (ADR-008).
fn has_7z() -> bool {
    let exe = format!("7z{}", std::env::consts::EXE_SUFFIX);
    std::env::var_os("PATH")
        .is_some_and(|path| std::env::split_paths(&path).any(|dir| dir.join(&exe).is_file()))
}

/// The volume 7-Zip must be pointed at (`.rar` / `.zip` for old-style splits).
fn main_part(set: &ArchiveSet) -> Option<&Path> {
    let ext = match set.kind {
        ArchiveKind::RarMultiOld => ".rar",
        ArchiveKind::ZipMulti2 => ".zip",
        _ => return set.parts.first().map(Path::new),
    };
    set.parts
        .iter()
        .find(|p| p.to_ascii_lowercase().ends_with(ext))
        .map(Path::new)
}

fn os(parts: &[&dyn AsRef<std::ffi::OsStr>]) -> OsString {
    parts.iter().fold(OsString::new(), |mut acc, p| {
        acc.push(p);
        acc
    })
}

/// Runs `7z` with stdin closed (an empty `-p` then fails instead of prompting).
fn run_7z(args: &[OsString]) -> Result<String, ExtractError> {
    let out = Command::new("7z")
        .args(args)
        .stdin(Stdio::null())
        .output()?;
    let stdout = String::from_utf8_lossy(&out.stdout).into_owned();
    if out.status.success() {
        return Ok(stdout);
    }
    let stderr = String::from_utf8_lossy(&out.stderr).into_owned();
    if format!("{stdout}{stderr}")
        .to_lowercase()
        .contains("wrong password")
    {
        return Err(ExtractError::WrongPassword);
    }
    Err(ExtractError::Cli {
        tool: "7z",
        code: out.status.code(),
        stderr,
    })
}

fn value<'a>(kv: &[(&str, &'a str)], k: &str) -> &'a str {
    kv.iter().find(|(key, _)| *key == k).map_or("", |(_, v)| *v)
}

/// Parses `7z l -slt`: entry blocks follow the `----------` line (the block above it is the archive).
fn parse_listing(text: &str) -> Vec<Entry> {
    let text = text.replace("\r\n", "\n");
    let body = text.split_once("\n----------\n").map_or("", |(_, b)| b);
    body.split("\n\n")
        .filter_map(|block| {
            let kv: Vec<(&str, &str)> = block
                .lines()
                .filter_map(|l| l.trim().split_once(" = "))
                .collect();
            let attrs = value(&kv, "Attributes");
            // Unix mode string (`lrwxrwxrwx`, `crw-...`) of anything that is not a file or dir.
            let special = attrs.split_whitespace().any(|t| {
                t.len() == 10
                    && !t.starts_with(['-', 'd'])
                    && t[1..].chars().all(|c| "rwxsStT-".contains(c))
            });
            let name = value(&kv, "Path");
            (!name.is_empty()).then(|| Entry {
                name: name.to_owned(),
                is_dir: value(&kv, "Folder") == "+" || attrs.starts_with('D'),
                is_link: special || !value(&kv, "Symbolic Link").is_empty(),
                size: value(&kv, "Size").parse().ok(),
            })
        })
        .collect()
}

fn extract_cli(
    archive: &Path,
    password: Option<&str>,
    dest: &Path,
    base_name: &str,
    sink: &mut Sink,
) -> Result<(), ExtractError> {
    let (a, p) = (
        archive.as_os_str().to_owned(),
        os(&[&"-p", &password.unwrap_or("")]),
    );
    let entries = parse_listing(&run_7z(&["l".into(), "-slt".into(), p.clone(), a.clone()])?);
    sink.plan(&entries, dest, base_name)?;
    // Pre-create directories so rollback tracks them; remember which files are new.
    let mut targets = Vec::new();
    for entry in &entries {
        let path = sink
            .root
            .join(sanitize_entry_path(&entry.name).unwrap_or_default());
        if entry.is_dir {
            sink.mkdirs(&path)?;
        } else {
            if let Some(parent) = path.parent() {
                sink.mkdirs(parent)?;
            }
            let fresh = fs::symlink_metadata(&path).is_err();
            targets.push((entry, path, fresh));
        }
    }
    sink.mkdirs(&sink.root.clone())?;
    let out = os(&[&"-o", &sink.root]);
    let result = run_7z(&["x".into(), "-y".into(), "-aos".into(), p, out, a]);
    for (entry, path, fresh) in targets {
        match fs::symlink_metadata(&path) {
            _ if !fresh => sink.skipped.push(path),
            Ok(meta) if entry.is_link || !meta.is_file() => {
                let _ = fs::remove_file(&path);
                sink.skipped.push(path);
            }
            Ok(_) => sink.created.push(path),
            Err(_) if entry.is_link => sink.skipped.push(path),
            Err(_) => {}
        }
    }
    result.map(|_| ())
}
