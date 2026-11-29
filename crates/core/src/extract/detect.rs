use std::collections::{BTreeMap, BTreeSet};
use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Serialize};

/// Archive format variants in exact `svn_trunk/src/org/jdownloader/extensions/extraction/multi/ArchiveType.java`
/// evaluation order ("DO NOT CHANGE ORDER: some archiveTypes share same extension!").
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ArchiveKind {
    RarMulti,
    RarMulti2,
    RarMultiOld,
    RarSingle,
    SevenZipMulti,
    ZipMulti2,
    ZipMulti,
    SevenZipSingle,
    ZipSingle,
    LhaSingle,
    TarSingle,
    ArjSingle,
    CpioSingle,
    TgzSingle,
    GzSingle,
    Bz2Single,
    XzSingle,
    NumericMulti,
}

impl ArchiveKind {
    #[must_use]
    pub const fn is_multipart(self) -> bool {
        matches!(
            self,
            Self::RarMulti
                | Self::RarMulti2
                | Self::RarMultiOld
                | Self::SevenZipMulti
                | Self::ZipMulti2
                | Self::ZipMulti
                | Self::NumericMulti
        )
    }
}

/// Matched archive metadata for a single filename.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ArchiveMatch {
    pub kind: ArchiveKind,
    pub base_name: String,
    /// Part number when multipart (for `RarMultiOld`, `.rar` = `0`, `.r00` = `1`, `.r01` = `2`, ...;
    /// for `ZipMulti2`, `.z01` = `1`, `.z02` = `2`, `.zip` = `None` final central directory).
    pub part_index: Option<usize>,
    pub part_width: usize,
    pub part_prefix: String,
    pub is_multipart: bool,
}

static RE_RAR_MULTI: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r"(?i)^(.*)\.(part|p)(\.?)(\d{1,3})(\..*?|)\.rar$")
        .unwrap_or_else(|_| unreachable!())
});
static RE_RAR_MULTI2: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r"(?i)^(.*)\.(\d{3})\.rar$").unwrap_or_else(|_| unreachable!())
});
static RE_RAR_OLD_PART: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    // Uses `[r-y]` (`.r00`..`.y99`, 800 volumes) so `.z01`..`.z99` resolves cleanly to `ZipMulti2`.
    Regex::new(r"(?i)^(.*)\.([r-y])(\d{2})$").unwrap_or_else(|_| unreachable!())
});
static RE_RAR_SINGLE: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r"(?i)^(.*)\.rar$").unwrap_or_else(|_| unreachable!())
});
static RE_7Z_MULTI: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r"(?i)^(.*)\.7z\.(\d{1,3})$").unwrap_or_else(|_| unreachable!())
});
static RE_ZIP_MULTI2_PART: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r"(?i)^(.*)\.z(\d{1,3})$").unwrap_or_else(|_| unreachable!())
});
static RE_ZIP_MULTI: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r"(?i)^(.*)\.zip\.(\d{1,3})$").unwrap_or_else(|_| unreachable!())
});
static RE_7Z_SINGLE: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r"(?i)^(.*)\.7z$").unwrap_or_else(|_| unreachable!())
});
static RE_ZIP_SINGLE: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r"(?i)^(.*)\.zip$").unwrap_or_else(|_| unreachable!())
});
static RE_SIMPLE_EXTS: LazyLock<Vec<(ArchiveKind, Regex)>> = LazyLock::new(|| {
    [
        (ArchiveKind::LhaSingle, r"(?i)^(.*)\.(?:lha|lzh)$"),
        (ArchiveKind::TarSingle, r"(?i)^(.*)\.tar$"),
        (ArchiveKind::ArjSingle, r"(?i)^(.*)\.arj$"),
        (ArchiveKind::CpioSingle, r"(?i)^(.*)\.cpio$"),
        (ArchiveKind::TgzSingle, r"(?i)^(.*)\.tgz$"),
        (ArchiveKind::GzSingle, r"(?i)^(.*)\.gz$"),
        (ArchiveKind::Bz2Single, r"(?i)^(.*)\.bz2$"),
        (ArchiveKind::XzSingle, r"(?i)^(.*)\.xz$"),
    ]
    .into_iter()
    .map(|(k, p)| (k, Regex::new(p).unwrap_or_else(|_| unreachable!())))
    .collect()
});
static RE_NUMERIC_MULTI: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r"(?i)^(.*)\.(\d{3})$").unwrap_or_else(|_| unreachable!())
});

fn detect_rar_archive(filename: &str) -> Option<ArchiveMatch> {
    if let Some(c) = RE_RAR_MULTI.captures(filename) {
        let num_str = c.get(4)?.as_str();
        let prefix = format!(
            "{}{}",
            c.get(2).map_or("part", |m| m.as_str()),
            c.get(3).map_or("", |m| m.as_str())
        );
        return Some(ArchiveMatch {
            kind: ArchiveKind::RarMulti,
            base_name: c.get(1)?.as_str().to_owned(),
            part_index: num_str.parse().ok(),
            part_width: num_str.len(),
            part_prefix: prefix,
            is_multipart: true,
        });
    }
    if let Some(c) = RE_RAR_MULTI2.captures(filename) {
        let num_str = c.get(2)?.as_str();
        return Some(ArchiveMatch {
            kind: ArchiveKind::RarMulti2,
            base_name: c.get(1)?.as_str().to_owned(),
            part_index: num_str.parse().ok(),
            part_width: num_str.len(),
            part_prefix: String::new(),
            is_multipart: true,
        });
    }
    if let Some(c) = RE_RAR_OLD_PART.captures(filename) {
        let letter = c.get(2)?.as_str().as_bytes().first()?.to_ascii_lowercase();
        let num: usize = c.get(3)?.as_str().parse().ok()?;
        let letter_offset = usize::from(letter.saturating_sub(b'r'));
        let idx = 1 + letter_offset * 100 + num;
        return Some(ArchiveMatch {
            kind: ArchiveKind::RarMultiOld,
            base_name: c.get(1)?.as_str().to_owned(),
            part_index: Some(idx),
            part_width: 2,
            part_prefix: String::new(),
            is_multipart: true,
        });
    }
    if let Some(c) = RE_RAR_SINGLE.captures(filename) {
        return Some(ArchiveMatch {
            kind: ArchiveKind::RarSingle,
            base_name: c.get(1)?.as_str().to_owned(),
            part_index: None,
            part_width: 0,
            part_prefix: String::new(),
            is_multipart: false,
        });
    }
    None
}

/// Detects archive type from filename in exact `ArchiveType.java` precedence order.
#[must_use]
pub fn detect_archive(filename: &str) -> Option<ArchiveMatch> {
    if let Some(rar) = detect_rar_archive(filename) {
        return Some(rar);
    }
    if let Some(c) = RE_7Z_MULTI.captures(filename) {
        let num_str = c.get(2)?.as_str();
        return Some(ArchiveMatch {
            kind: ArchiveKind::SevenZipMulti,
            base_name: c.get(1)?.as_str().to_owned(),
            part_index: num_str.parse().ok(),
            part_width: num_str.len(),
            part_prefix: String::new(),
            is_multipart: true,
        });
    }
    if let Some(c) = RE_ZIP_MULTI2_PART.captures(filename) {
        let num_str = c.get(2)?.as_str();
        return Some(ArchiveMatch {
            kind: ArchiveKind::ZipMulti2,
            base_name: c.get(1)?.as_str().to_owned(),
            part_index: num_str.parse().ok(),
            part_width: num_str.len(),
            part_prefix: String::new(),
            is_multipart: true,
        });
    }
    if let Some(c) = RE_ZIP_MULTI.captures(filename) {
        let num_str = c.get(2)?.as_str();
        return Some(ArchiveMatch {
            kind: ArchiveKind::ZipMulti,
            base_name: c.get(1)?.as_str().to_owned(),
            part_index: num_str.parse().ok(),
            part_width: num_str.len(),
            part_prefix: String::new(),
            is_multipart: true,
        });
    }
    if let Some(c) = RE_7Z_SINGLE.captures(filename) {
        return Some(ArchiveMatch {
            kind: ArchiveKind::SevenZipSingle,
            base_name: c.get(1)?.as_str().to_owned(),
            part_index: None,
            part_width: 0,
            part_prefix: String::new(),
            is_multipart: false,
        });
    }
    if let Some(c) = RE_ZIP_SINGLE.captures(filename) {
        return Some(ArchiveMatch {
            kind: ArchiveKind::ZipSingle,
            base_name: c.get(1)?.as_str().to_owned(),
            part_index: None,
            part_width: 0,
            part_prefix: String::new(),
            is_multipart: false,
        });
    }
    for (kind, re) in &*RE_SIMPLE_EXTS {
        if let Some(c) = re.captures(filename) {
            return Some(ArchiveMatch {
                kind: *kind,
                base_name: c.get(1)?.as_str().to_owned(),
                part_index: None,
                part_width: 0,
                part_prefix: String::new(),
                is_multipart: false,
            });
        }
    }
    if let Some(c) = RE_NUMERIC_MULTI.captures(filename) {
        let num_str = c.get(2)?.as_str();
        return Some(ArchiveMatch {
            kind: ArchiveKind::NumericMulti,
            base_name: c.get(1)?.as_str().to_owned(),
            part_index: num_str.parse().ok(),
            part_width: num_str.len(),
            part_prefix: String::new(),
            is_multipart: true,
        });
    }
    None
}

/// Split-file container formats (`svn_trunk/src/org/jdownloader/extensions/extraction/split/SplitType.java`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SplitKind {
    XtreamSplit,
    HjSplit,
    UnixSplit,
    HachaSplit,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SplitMatch {
    pub kind: SplitKind,
    pub base_name: String,
    pub part_token: String,
}

static RE_SPLIT_XTM: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r"(?i)^(.*)\.(\d{1,3})\.xtm$").unwrap_or_else(|_| unreachable!())
});
static RE_SPLIT_HJ: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r"(?i)^(.*)\.([0-9]{3})$").unwrap_or_else(|_| unreachable!())
});
static RE_SPLIT_UNIX: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r"^(.*)\.([a-z]{2,4})$").unwrap_or_else(|_| unreachable!())
});
static RE_SPLIT_HACHA: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r"(?i)^(.*)\.(\d|[1-9][0-9]{1,2})$").unwrap_or_else(|_| unreachable!())
});

/// Detects split-file formats (`SplitType.java`).
#[must_use]
pub fn detect_split(filename: &str) -> Option<SplitMatch> {
    if let Some(c) = RE_SPLIT_XTM.captures(filename) {
        return Some(SplitMatch {
            kind: SplitKind::XtreamSplit,
            base_name: c.get(1)?.as_str().to_owned(),
            part_token: c.get(2)?.as_str().to_owned(),
        });
    }
    if let Some(c) = RE_SPLIT_HJ.captures(filename) {
        return Some(SplitMatch {
            kind: SplitKind::HjSplit,
            base_name: c.get(1)?.as_str().to_owned(),
            part_token: c.get(2)?.as_str().to_owned(),
        });
    }
    if let Some(c) = RE_SPLIT_UNIX.captures(filename) {
        return Some(SplitMatch {
            kind: SplitKind::UnixSplit,
            base_name: c.get(1)?.as_str().to_owned(),
            part_token: c.get(2)?.as_str().to_owned(),
        });
    }
    if let Some(c) = RE_SPLIT_HACHA.captures(filename) {
        return Some(SplitMatch {
            kind: SplitKind::HachaSplit,
            base_name: c.get(1)?.as_str().to_owned(),
            part_token: c.get(2)?.as_str().to_owned(),
        });
    }
    None
}

/// Grouped archive volumes + missing-part diagnostics.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ArchiveSet {
    pub kind: ArchiveKind,
    pub base_name: String,
    pub parts: Vec<String>,
    pub missing_parts: Vec<String>,
}

impl ArchiveSet {
    #[must_use]
    pub const fn is_complete(&self) -> bool {
        self.missing_parts.is_empty()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum GroupFamily {
    RarMulti,
    RarMulti2,
    RarClassic, // merges RarSingle (.rar) + RarMultiOld (.r00..)
    SevenZipMulti,
    ZipClassic, // merges ZipSingle (.zip) + ZipMulti2 (.z01..)
    ZipMulti,
    Single(ArchiveKind),
    NumericMulti,
}

fn family_of(kind: ArchiveKind) -> GroupFamily {
    match kind {
        ArchiveKind::RarMulti => GroupFamily::RarMulti,
        ArchiveKind::RarMulti2 => GroupFamily::RarMulti2,
        ArchiveKind::RarSingle | ArchiveKind::RarMultiOld => GroupFamily::RarClassic,
        ArchiveKind::SevenZipMulti => GroupFamily::SevenZipMulti,
        ArchiveKind::ZipSingle | ArchiveKind::ZipMulti2 => GroupFamily::ZipClassic,
        ArchiveKind::ZipMulti => GroupFamily::ZipMulti,
        ArchiveKind::NumericMulti => GroupFamily::NumericMulti,
        other => GroupFamily::Single(other),
    }
}

/// Groups archive filenames into logical `ArchiveSet`s and computes any missing multipart volumes.
#[must_use]
pub fn group_archive_sets(filenames: &[&str]) -> Vec<ArchiveSet> {
    let mut grouped: BTreeMap<(GroupFamily, String), Vec<(String, ArchiveMatch)>> = BTreeMap::new();

    for &name in filenames {
        if let Some(m) = detect_archive(name) {
            let key = (family_of(m.kind), m.base_name.to_ascii_lowercase());
            grouped.entry(key).or_default().push((name.to_owned(), m));
        }
    }

    let mut sets = Vec::with_capacity(grouped.len());
    for ((family, _), mut items) in grouped {
        items.sort_by(|a, b| a.0.cmp(&b.0));
        let base_name = items[0].1.base_name.clone();
        let parts: Vec<String> = items.iter().map(|(n, _)| n.clone()).collect();

        let (kind, missing_parts) = resolve_set_kind_and_missing(family, &base_name, &items);
        sets.push(ArchiveSet {
            kind,
            base_name,
            parts,
            missing_parts,
        });
    }
    sets
}

fn resolve_set_kind_and_missing(
    family: GroupFamily,
    base: &str,
    items: &[(String, ArchiveMatch)],
) -> (ArchiveKind, Vec<String>) {
    match family {
        GroupFamily::RarMulti => {
            let width = items.iter().map(|(_, m)| m.part_width).max().unwrap_or(2);
            let prefix = items
                .first()
                .map_or("part", |(_, m)| m.part_prefix.as_str());
            let present: BTreeSet<usize> = items.iter().filter_map(|(_, m)| m.part_index).collect();
            let max_idx = present.iter().copied().max().unwrap_or(1);
            let missing = (1..=max_idx)
                .filter(|idx| !present.contains(idx))
                .map(|idx| format!("{base}.{prefix}{idx:0width$}.rar"))
                .collect();
            (ArchiveKind::RarMulti, missing)
        }
        GroupFamily::RarMulti2 => {
            let present: BTreeSet<usize> = items.iter().filter_map(|(_, m)| m.part_index).collect();
            let start = usize::from(!present.contains(&0));
            let max_idx = present.iter().copied().max().unwrap_or(start);
            let missing = (start..=max_idx)
                .filter(|idx| !present.contains(idx))
                .map(|idx| format!("{base}.{idx:03}.rar"))
                .collect();
            (ArchiveKind::RarMulti2, missing)
        }
        GroupFamily::RarClassic => {
            let has_old_parts = items
                .iter()
                .any(|(_, m)| m.kind == ArchiveKind::RarMultiOld);
            if !has_old_parts {
                return (ArchiveKind::RarSingle, Vec::new());
            }
            let has_rar = items.iter().any(|(_, m)| m.kind == ArchiveKind::RarSingle);
            let present: BTreeSet<usize> = items.iter().filter_map(|(_, m)| m.part_index).collect();
            let max_idx = present.iter().copied().max().unwrap_or(1);
            let mut missing = Vec::new();
            if !has_rar {
                missing.push(format!("{base}.rar"));
            }
            for idx in 1..=max_idx {
                if !present.contains(&idx) {
                    let zero_based = idx - 1;
                    let letter_off = u8::try_from(zero_based / 100).unwrap_or(0);
                    let letter = char::from(b'r'.saturating_add(letter_off));
                    let num = zero_based % 100;
                    missing.push(format!("{base}.{letter}{num:02}"));
                }
            }
            (ArchiveKind::RarMultiOld, missing)
        }
        GroupFamily::SevenZipMulti => {
            let width = items.iter().map(|(_, m)| m.part_width).max().unwrap_or(3);
            let present: BTreeSet<usize> = items.iter().filter_map(|(_, m)| m.part_index).collect();
            let max_idx = present.iter().copied().max().unwrap_or(1);
            let missing = (1..=max_idx)
                .filter(|idx| !present.contains(idx))
                .map(|idx| format!("{base}.7z.{idx:0width$}"))
                .collect();
            (ArchiveKind::SevenZipMulti, missing)
        }
        GroupFamily::ZipMulti => {
            let width = items.iter().map(|(_, m)| m.part_width).max().unwrap_or(3);
            let present: BTreeSet<usize> = items.iter().filter_map(|(_, m)| m.part_index).collect();
            let max_idx = present.iter().copied().max().unwrap_or(1);
            let missing = (1..=max_idx)
                .filter(|idx| !present.contains(idx))
                .map(|idx| format!("{base}.zip.{idx:0width$}"))
                .collect();
            (ArchiveKind::ZipMulti, missing)
        }
        GroupFamily::ZipClassic => {
            let has_z_parts = items.iter().any(|(_, m)| m.kind == ArchiveKind::ZipMulti2);
            if !has_z_parts {
                return (ArchiveKind::ZipSingle, Vec::new());
            }
            let has_zip = items.iter().any(|(_, m)| m.kind == ArchiveKind::ZipSingle);
            let width = items.iter().map(|(_, m)| m.part_width).max().unwrap_or(2);
            let present: BTreeSet<usize> = items.iter().filter_map(|(_, m)| m.part_index).collect();
            let max_idx = present.iter().copied().max().unwrap_or(1);
            let mut missing: Vec<String> = (1..=max_idx)
                .filter(|idx| !present.contains(idx))
                .map(|idx| format!("{base}.z{idx:0width$}"))
                .collect();
            if !has_zip {
                missing.push(format!("{base}.zip"));
            }
            (ArchiveKind::ZipMulti2, missing)
        }
        GroupFamily::NumericMulti => {
            let present: BTreeSet<usize> = items.iter().filter_map(|(_, m)| m.part_index).collect();
            let max_idx = present.iter().copied().max().unwrap_or(1);
            let missing = (1..=max_idx)
                .filter(|idx| !present.contains(idx))
                .map(|idx| format!("{base}.{idx:03}"))
                .collect();
            (ArchiveKind::NumericMulti, missing)
        }
        GroupFamily::Single(kind) => (kind, Vec::new()),
    }
}
