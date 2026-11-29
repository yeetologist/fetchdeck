//! Post-download archive extraction: ZIP / 7z in pure Rust, RAR (and other formats) via a system CLI.

use std::ffi::OsString;
use std::fs::{self, File, OpenOptions};
use std::io::{self, BufReader, Read, Seek, SeekFrom, Write};
use std::path::{MAIN_SEPARATOR_STR, Path, PathBuf};
use std::process::{Command, Stdio};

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
    #[error("no RAR-capable extractor (7z, unrar, unar) found on PATH")]
    NoRarBackend,
    #[error("{tool} exited with {code:?}: {stderr}")]
    Cli {
        tool: &'static str,
        code: Option<i32>,
        stderr: String,
    },
}

/// Outcome of one successful archive-set extraction.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExtractReport {
    /// Directory the entries were written into (smart subfolder when one was needed).
    pub dest: PathBuf,
    pub extracted: Vec<PathBuf>,
    /// Entries left alone: target already existed, or a link / special file.
    pub skipped: Vec<PathBuf>,
    /// The candidate password that opened the archive (\`None\` = no password needed).
    pub password: Option<String>,
}

/// Extracts \`set\` (whose \`parts\` are file paths) under \`dest\`, trying no password first and
/// then each of \`passwords\` in order. Source archives are never modified or deleted.
pub fn extract_set(
    set: &ArchiveSet,
    dest: &Path,
    passwords: &[String],
) -> Result<ExtractReport, ExtractError> {
    if !set.is_complete() {
        return Err(ExtractError::Incomplete(set.missing_parts.clone()));
    }
    let parts: Vec<&Path> = set.parts.iter().map(Path::new).collect();
    let backend = match set.kind {
        ArchiveKind::ZipSingle | ArchiveKind::ZipMulti => Backend::Zip,
        ArchiveKind::SevenZipSingle | ArchiveKind::SevenZipMulti => Backend::SevenZ,
        _ => Backend::Cli(find_tool().ok_or(ExtractError::NoRarBackend)?),
    };
    for password in std::iter::once(None).chain(passwords.iter().map(|p| Some(p.as_str()))) {
        let mut sink = Sink::default();
        let result = match backend {
            Backend::Zip => extract_zip(&parts, password, dest, &set.base_name, &mut sink),
            Backend::SevenZ => extract_7z(&parts, password, dest, &set.base_name, &mut sink),
            Backend::Cli(tool) => {
                let main = main_part(set).ok_or_else(|| ExtractError::Incomplete(Vec::new()))?;
                extract_cli(tool, main, password, dest, &set.base_name, &mut sink)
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
    Cli(Tool),
}

struct Entry {
    name: String,
    is_dir: bool,
    /// Symlink, hardlink or other special file: never materialized.
    is_link: bool,
    size: Option<u64>,
}

/// Tracks what one extraction attempt wrote so a failed attempt can be undone.
#[derive(Default)]
struct Sink {
    root: PathBuf,
    created: Vec<PathBuf>,
    created_dirs: Vec<PathBuf>,
    skipped: Vec<PathBuf>,
}

impl Sink {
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
            Some(name) if manifest.needs_smart_subfolder() => dest.join(name),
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

/// Presents ordered split volumes (\`.001\`, \`.002\`, ...) as one seekable stream.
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

#[derive(Clone, Copy)]
enum Tool {
    SevenZip,
    Unrar,
    Unar,
}

fn find_tool() -> Option<Tool> {
    let path = std::env::var_os("PATH")?;
    [
        (Tool::SevenZip, "7z"),
        (Tool::Unrar, "unrar"),
        (Tool::Unar, "unar"),
    ]
    .into_iter()
    .find(|(_, bin)| {
        let exe = format!("{bin}{}", std::env::consts::EXE_SUFFIX);
        std::env::split_paths(&path).any(|dir| dir.join(&exe).is_file())
    })
    .map(|(tool, _)| tool)
}

/// The volume a CLI extractor must be pointed at (\`.rar\` / \`.zip\` for old-style splits).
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

/// (program, args) to list and to extract \`archive\` into \`root\` without overwriting.
fn cli_commands(
    tool: Tool,
    archive: &Path,
    password: Option<&str>,
    root: &Path,
) -> [(&'static str, Vec<OsString>); 2] {
    let a = archive.as_os_str().to_owned();
    match tool {
        Tool::SevenZip => {
            let p = os(&[&"-p", &password.unwrap_or("")]);
            [
                ("7z", vec!["l".into(), "-slt".into(), p.clone(), a.clone()]),
                (
                    "7z",
                    vec![
                        "x".into(),
                        "-y".into(),
                        "-aos".into(),
                        p,
                        os(&[&"-o", &root]),
                        a,
                    ],
                ),
            ]
        }
        Tool::Unrar => {
            let p = os(&[&"-p", &password.unwrap_or("-")]);
            [
                ("unrar", vec!["lt".into(), p.clone(), a.clone()]),
                (
                    "unrar",
                    vec![
                        "x".into(),
                        "-o-".into(),
                        "-y".into(),
                        p,
                        a,
                        os(&[&root, &MAIN_SEPARATOR_STR]),
                    ],
                ),
            ]
        }
        Tool::Unar => {
            let p: Vec<OsString> =
                password.map_or_else(Vec::new, |pw| vec!["-p".into(), pw.into()]);
            let list = [vec!["-j".into()], p.clone(), vec![a.clone()]].concat();
            let extract = [
                vec![
                    "-D".into(),
                    "-s".into(),
                    "-o".into(),
                    root.as_os_str().to_owned(),
                ],
                p,
                vec![a],
            ]
            .concat();
            [("lsar", list), ("unar", extract)]
        }
    }
}

fn run(program: &'static str, args: &[OsString]) -> Result<String, ExtractError> {
    let out = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .output()?;
    let stdout = String::from_utf8_lossy(&out.stdout).into_owned();
    if out.status.success() {
        return Ok(stdout);
    }
    let stderr = String::from_utf8_lossy(&out.stderr).into_owned();
    // unrar exits 11 on a bad password; 7z / unar only say so in their output.
    if out.status.code() == Some(11)
        || format!("{stdout}{stderr}")
            .to_lowercase()
            .contains("password")
    {
        return Err(ExtractError::WrongPassword);
    }
    Err(ExtractError::Cli {
        tool: program,
        code: out.status.code(),
        stderr,
    })
}

/// Parses blank-line separated \`key<sep>value\` blocks (\`7z l -slt\`, \`unrar lt\`).
fn kv_entries(
    text: &str,
    sep: &str,
    name_key: &str,
    kind: impl Fn(&[(&str, &str)]) -> (bool, bool),
) -> Vec<Entry> {
    text.replace("\r\n", "\n")
        .split("\n\n")
        .filter_map(|block| {
            let kv: Vec<(&str, &str)> = block
                .lines()
                .filter_map(|l| l.trim().split_once(sep))
                .collect();
            let get = |k: &str| kv.iter().find(|(key, _)| *key == k).map(|(_, v)| *v);
            let name = get(name_key)?.to_owned();
            let (is_dir, is_link) = kind(&kv);
            Some(Entry {
                name,
                is_dir,
                is_link,
                size: get("Size").and_then(|s| s.parse().ok()),
            })
        })
        .collect()
}

fn value<'a>(kv: &[(&str, &'a str)], k: &str) -> &'a str {
    kv.iter().find(|(key, _)| *key == k).map_or("", |(_, v)| *v)
}

fn parse_listing(tool: Tool, text: &str) -> Result<Vec<Entry>, ExtractError> {
    Ok(match tool {
        // Entries follow the \`----------\` line; the block above it describes the archive itself.
        Tool::SevenZip => {
            let body = text.replace("\r\n", "\n");
            let body = body.split_once("\n----------\n").map_or("", |(_, b)| b);
            kv_entries(body, " = ", "Path", |kv| {
                let attrs = value(kv, "Attributes");
                let is_dir = value(kv, "Folder") == "+" || attrs.starts_with('D');
                // Unix mode string (\`lrwxrwxrwx\`, \`crw-...\`) of anything that is not a file or dir.
                let special = attrs.split_whitespace().any(|t| {
                    t.len() == 10
                        && !t.starts_with(['-', 'd'])
                        && t[1..].chars().all(|c| "rwxsStT-".contains(c))
                });
                (is_dir, special || !value(kv, "Symbolic Link").is_empty())
            })
        }
        Tool::Unrar => kv_entries(text, ": ", "Name", |kv| {
            let kind = value(kv, "Type");
            (kind == "Directory", kind != "File" && kind != "Directory")
        }),
        Tool::Unar => {
            let json: serde_json::Value = serde_json::from_str(text)
                .map_err(|e| ExtractError::Io(io::Error::new(io::ErrorKind::InvalidData, e)))?;
            let truthy = |v: &serde_json::Value, k: &str| {
                v.get(k).is_some_and(|x| {
                    x.as_bool().unwrap_or(false) || x.as_i64().is_some_and(|n| n != 0)
                })
            };
            json.get("lsarContents")
                .and_then(serde_json::Value::as_array)
                .map_or_default(|items| {
                    items
                        .iter()
                        .filter_map(|v| {
                            Some(Entry {
                                name: v.get("XADFileName")?.as_str()?.to_owned(),
                                is_dir: truthy(v, "XADIsDirectory"),
                                is_link: truthy(v, "XADIsLink") || truthy(v, "XADIsHardLink"),
                                size: v.get("XADFileSize").and_then(serde_json::Value::as_u64),
                            })
                        })
                        .collect()
                })
        }
    })
}

fn extract_cli(
    tool: Tool,
    archive: &Path,
    password: Option<&str>,
    dest: &Path,
    base_name: &str,
    sink: &mut Sink,
) -> Result<(), ExtractError> {
    let [(list_bin, list_args), _] = cli_commands(tool, archive, password, dest);
    let entries = parse_listing(tool, &run(list_bin, &list_args)?)?;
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
    let [_, (bin, args)] = cli_commands(tool, archive, password, &sink.root);
    let result = run(bin, &args);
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
