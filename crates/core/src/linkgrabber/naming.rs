use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Serialize};

/// High-level file category matching `CompiledFiletypeFilter.FILETYPE`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FileType {
    Audio,
    Archive,
    Video,
    Document,
    Executable,
    Subtitle,
    Hash,
    Image,
    Unknown,
}

static NUMBERED_RAR_EXT: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r"(?i)^(?:r\d{2,3}|part\d+\.rar)$").unwrap_or_else(|_| unreachable!())
});
static NUMBERED_ZIP_EXT: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r"(?i)^(?:z\d{2,3}|7z\.\d{2,3}|zip\.\d{2,3})$").unwrap_or_else(|_| unreachable!())
});
static PAR_EXT: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r"(?i)^(?:par2?|p\d{2,3}|vol\d+(?:[+-]\d+)?\.par2)$")
        .unwrap_or_else(|_| unreachable!())
});

/// Classifies a file extension (with or without leading `.`) into a `FileType`.
#[must_use]
pub fn classify_extension(ext: &str) -> FileType {
    let trimmed = ext.trim().trim_start_matches('.');
    if trimmed.is_empty() {
        return FileType::Unknown;
    }
    let lower = trimmed.to_ascii_lowercase();
    match lower.as_str() {
        "zip" | "rar" | "rev" | "7z" | "tar" | "gz" | "gzip" | "bz2" | "bzip2" | "xz" | "lz"
        | "lzma" | "zst" | "zstd" | "cab" | "iso" | "isz" | "ace" | "arj" | "lzh" | "tgz"
        | "tbz2" | "txz" => FileType::Archive,
        "mp4" | "mkv" | "avi" | "mov" | "wmv" | "flv" | "webm" | "m4v" | "mpg" | "mpeg" | "ts"
        | "m2ts" | "vob" | "ogv" | "3gp" => FileType::Video,
        "mp3" | "flac" | "wav" | "aac" | "ogg" | "opus" | "m4a" | "wma" | "alac" | "aiff"
        | "ape" | "mid" | "midi" => FileType::Audio,
        "jpg" | "jpeg" | "png" | "gif" | "webp" | "bmp" | "svg" | "tif" | "tiff" | "ico"
        | "avif" | "heic" | "psd" => FileType::Image,
        "txt" | "pdf" | "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "odt" | "ods"
        | "odp" | "rtf" | "md" | "csv" | "epub" | "mobi" | "azw3" | "nfo" | "html" | "htm"
        | "xml" | "json" | "yaml" | "yml" => FileType::Document,
        "exe" | "msi" | "dll" | "bat" | "cmd" | "sh" | "appimage" | "deb" | "rpm" | "dmg"
        | "pkg" | "apk" | "jar" | "bin" => FileType::Executable,
        "srt" | "ass" | "ssa" | "vtt" | "sub" | "idx" | "sup" => FileType::Subtitle,
        "sfv" | "md5" | "sha" | "sha1" | "sha256" | "sha512" | "crc" => FileType::Hash,
        _ => {
            if NUMBERED_RAR_EXT.is_match(&lower) || NUMBERED_ZIP_EXT.is_match(&lower) {
                FileType::Archive
            } else if PAR_EXT.is_match(&lower) {
                FileType::Hash
            } else {
                FileType::Unknown
            }
        }
    }
}

static DOUBLE_DOT_PART_RAR: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r"(?i)(\.part[0-9]+\.rar)$").unwrap_or_else(|_| unreachable!())
});
static DOUBLE_DOT_7Z: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r"(?i)(\.7z\.[0-9]+)$").unwrap_or_else(|_| unreachable!())
});

/// Parsed filename metadata matching `svn_trunk/src/jd/plugins/ParsedFilename.java`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ParsedFilename {
    original: String,
    stem: String,
    stem_advanced: String,
    extension: Option<String>,
    extension_advanced: Option<String>,
    file_type: FileType,
    is_multipart_archive: bool,
}

impl ParsedFilename {
    #[must_use]
    pub fn parse(filename: &str) -> Self {
        let mut ext_advanced: Option<String> = None;
        let mut is_multipart_archive = false;

        let (stem, extension, file_type) = if let Some(dot_pos) = filename.rfind('.') {
            let ext = &filename[dot_pos..];
            let base = &filename[..dot_pos];
            let ft = classify_extension(ext);
            if base.contains('.') {
                for pat in [&*DOUBLE_DOT_PART_RAR, &*DOUBLE_DOT_7Z] {
                    if let Some(m) = pat.find(filename) {
                        ext_advanced = Some(m.as_str().to_owned());
                        is_multipart_archive = true;
                        break;
                    }
                }
            }
            (base.to_owned(), Some(ext.to_owned()), ft)
        } else {
            (filename.to_owned(), None, FileType::Unknown)
        };

        let (extension_advanced, stem_advanced) = if let Some(ref adv) = ext_advanced {
            let stripped = filename
                .strip_suffix(adv.as_str())
                .unwrap_or(&stem)
                .to_owned();
            (Some(adv.clone()), stripped)
        } else {
            (extension.clone(), stem.clone())
        };

        Self {
            original: filename.to_owned(),
            stem,
            stem_advanced,
            extension,
            extension_advanced,
            file_type,
            is_multipart_archive,
        }
    }

    #[must_use]
    pub fn original(&self) -> &str {
        &self.original
    }

    #[must_use]
    pub fn stem(&self) -> &str {
        &self.stem
    }

    #[must_use]
    pub fn stem_advanced(&self) -> &str {
        &self.stem_advanced
    }

    /// Extension including leading dot (e.g. `".rar"`), without multipart prefix.
    #[must_use]
    pub fn extension(&self) -> Option<&str> {
        self.extension.as_deref()
    }

    /// Extension including multipart prefix when detected (e.g. `".part01.rar"` or `".7z.001"`).
    #[must_use]
    pub fn extension_advanced(&self) -> Option<&str> {
        self.extension_advanced.as_deref()
    }

    #[must_use]
    pub const fn file_type(&self) -> FileType {
        self.file_type
    }

    #[must_use]
    pub const fn is_multipart_archive(&self) -> bool {
        self.is_multipart_archive
    }
}

// Archive-stripping regexes from `svn_trunk/src/jd/controlling/linkcollector/LinknameCleaner.java`
static RAR_PATS: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    [
        r"(?i)^(.*)(?:\.|_|-)pa?r?t?\.?[0-9]+\.(?:rar|rev|exe)(?:$|\.html?)",
        r"(?i)^(.*)(?:\.|_|-)part\.?0*1\.(?:rar|rev|exe)(?:$|\.html?)",
        r"(?i)^(.*)\.(?:rar|rev)(?:$|\.html?)",
        r"(?i)^(.*)\.r\d+(?:$|\.html?)",
    ]
    .iter()
    .map(|p| Regex::new(p).unwrap_or_else(|_| unreachable!()))
    .collect()
});

static ZIP_PATS: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    [
        r"(?i)^(.*)\.zip(?:$|\.html?)",
        r"(?i)^(.*)\.z\d+(?:$|\.html?)",
        r"(?i)^(.*)\.7z\.\d+(?:$|\.html?)",
        r"(?i)^(.*)\.a.(?:$|\.html?)",
    ]
    .iter()
    .map(|p| Regex::new(p).unwrap_or_else(|_| unreachable!()))
    .collect()
});

static ISZ_PATS: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    [r"(?i)^(.*)\.isz(?:$|\.html?)", r"(?i)^(.*)\.i\d{2}$"]
        .iter()
        .map(|p| Regex::new(p).unwrap_or_else(|_| unreachable!()))
        .collect()
});

static XTM_PAT: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r"^(.+)\.\d+\.xtm(?:$|\.html?)").unwrap_or_else(|_| unreachable!())
});

static FFSJ_PATS: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    [r"^(.*)\._(?:_[a-z]|[a-z]{2})(?:\.|$)", r"(?i)^(.+)\.\d{3}$"]
        .iter()
        .map(|p| Regex::new(p).unwrap_or_else(|_| unreachable!()))
        .collect()
});

static PART_INLINE_PAT: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r"(?i)(part\d+)").unwrap_or_else(|_| unreachable!())
});

static MULTI_DOT_PAT: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r"\.{2,}").unwrap_or_else(|_| unreachable!())
});

/// Filename and package-name sanitization/derivation matching `LinknameCleaner.java`.
pub struct FilenameNormalizer;

impl FilenameNormalizer {
    /// Replaces OS-forbidden path characters (`<>:"/\|?*` + control chars) and trims trailing
    /// dots/spaces (Windows-safe).
    #[must_use]
    pub fn clean_filename(filename: &str) -> String {
        let mut out = String::with_capacity(filename.len());
        for ch in filename.chars() {
            if matches!(
                ch,
                '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' | '\0'..='\x1F'
            ) {
                out.push('_');
            } else {
                out.push(ch);
            }
        }
        let trimmed = out.trim().trim_end_matches(['.', ' ']);
        if trimmed.is_empty() {
            filename.to_owned()
        } else {
            trimmed.to_owned()
        }
    }

    /// Shortens a non-multipart filename to at most `max_chars` Unicode scalar values while
    /// preserving its extension (`LinknameCleaner.shortenFilename`).
    #[must_use]
    pub fn shorten_filename(parsed: &ParsedFilename, max_chars: usize) -> Option<String> {
        if max_chars == 0 || parsed.is_multipart_archive() {
            return None;
        }
        let ext = parsed.extension_advanced();
        let ext_len = ext.map_or(0, |e| e.chars().count());
        if ext_len > max_chars {
            return None;
        }
        let max_stem = max_chars - ext_len;
        let mut stem = parsed.stem_advanced().trim().to_owned();
        if stem.chars().count() > max_stem {
            stem = stem.chars().take(max_stem).collect::<String>();
            stem = stem.trim().to_owned();
        }
        if let Some(ext_str) = ext {
            stem.push_str(ext_str);
        }
        Some(stem)
    }

    /// Cleans a package name, optionally collapsing `.` / `_` / repeated spaces into single spaces
    /// (`LinknameCleaner.cleanPackagename`).
    #[must_use]
    pub fn clean_package_name(package_name: &str, replace_separators: bool) -> String {
        let mut ret = package_name.to_owned();
        if replace_separators {
            let chars: Vec<char> = ret.chars().collect();
            let mut sb = String::with_capacity(ret.len());
            let mut last_was_space = false;
            for (i, &c) in chars.iter().enumerate() {
                if c == '_' || c == '.' {
                    let next_is_space = chars.get(i + 1).is_some_and(|&n| n == ' ');
                    if !last_was_space && !next_is_space {
                        sb.push(' ');
                        last_was_space = true;
                    }
                } else if c == ' ' {
                    if !last_was_space {
                        sb.push(c);
                        last_was_space = true;
                    }
                } else {
                    sb.push(c);
                    last_was_space = false;
                }
            }
            sb.trim().clone_into(&mut ret);
        }
        Self::clean_filename(&ret)
    }

    /// Derives a package name from a filename (`LinknameCleaner.derivePackagenameFromFilename`).
    #[must_use]
    pub fn derive_package_name(filename: &str) -> Option<String> {
        if filename.is_empty() {
            return None;
        }
        let mut name = filename.to_owned();
        let mut has_known_ext = false;
        let mut skipped_groups = [false; 5]; // rar, zip, isz, xtm, ffsj

        // Step 1: Remove known archive extensions iteratively.
        loop {
            let mut matched_group: Option<usize> = None;
            let groups: [(usize, &[Regex]); 4] = [
                (0, &RAR_PATS),
                (1, &ZIP_PATS),
                (2, &ISZ_PATS),
                (4, &FFSJ_PATS),
            ];
            for (group_id, pats) in groups {
                if skipped_groups[group_id] {
                    continue;
                }
                if let Some(stripped) = apply_first_group_match(&name, pats) {
                    name = stripped;
                    matched_group = Some(group_id);
                    break;
                }
            }
            if matched_group.is_none()
                && !skipped_groups[3]
                && let Some(caps) = XTM_PAT.captures(&name)
                && let Some(m) = caps.get(1)
            {
                name = m.as_str().to_owned();
                matched_group = Some(3);
            }

            if let Some(group_id) = matched_group {
                has_known_ext = true;
                skipped_groups[group_id] = true;
            } else {
                break;
            }
        }

        // Step 2: Cut inline `part\d+` token if remaining name length > 3.
        if let Some(m) = PART_INLINE_PAT.find(&name) {
            let mut candidate = String::with_capacity(name.len());
            candidate.push_str(&name[..m.start()]);
            candidate.push_str(&name[m.end()..]);
            let collapsed = MULTI_DOT_PAT.replace_all(&candidate, ".").into_owned();
            if collapsed.len() > 3 {
                name = collapsed;
            }
        }

        // Step 3: Remove other known file extensions (or short <=4-char alphanumeric extensions if
        // no archive extension was already stripped).
        while let Some(last_dot) = name.rfind('.') {
            if last_dot == 0 {
                break;
            }
            let ext = &name[last_dot + 1..];
            if classify_extension(ext) != FileType::Unknown {
                name.truncate(last_dot);
                continue;
            }
            if !has_known_ext
                && !ext.is_empty()
                && ext.len() <= 4
                && ext.bytes().all(|b| b.is_ascii_alphanumeric())
            {
                name.truncate(last_dot);
                continue;
            }
            break;
        }

        // Step 4: Remove trailing separators (`,`, `_`, `-`) while keeping non-empty prefix.
        let trimmed_len = name.trim_end_matches([',', '_', '-']).len();
        if trimmed_len > 0 {
            name.truncate(trimmed_len);
        }

        Some(name)
    }
}

fn apply_first_group_match(name: &str, patterns: &[Regex]) -> Option<String> {
    for pat in patterns {
        if let Some(caps) = pat.captures(name)
            && let Some(m) = caps.get(1)
            && m.as_str() != name
        {
            return Some(m.as_str().to_owned());
        }
    }
    None
}
