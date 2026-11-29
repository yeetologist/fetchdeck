use std::collections::BTreeMap;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

/// Tree node representing a file or directory inside an archive manifest.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PackedEntry {
    pub name: String,
    pub path: String,
    pub is_directory: bool,
    pub size: Option<u64>,
    pub children: BTreeMap<String, PackedEntry>,
    pub directory_size: u64,
    pub file_count: usize,
    pub directory_count: usize,
}

impl PackedEntry {
    fn new_dir(name: String, path: String) -> Self {
        Self {
            name,
            path,
            is_directory: true,
            size: None,
            children: BTreeMap::new(),
            directory_size: 0,
            file_count: 0,
            directory_count: 0,
        }
    }

    fn new_file(name: String, path: String, size: Option<u64>) -> Self {
        Self {
            name,
            path,
            is_directory: false,
            size,
            children: BTreeMap::new(),
            directory_size: 0,
            file_count: 0,
            directory_count: 0,
        }
    }
}

/// Hierarchical archive content view with ADR-015 smart subfolder logic.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ArchiveManifest {
    root: PackedEntry,
    total_file_count: usize,
    total_folder_count: usize,
    total_size: u64,
}

impl Default for ArchiveManifest {
    fn default() -> Self {
        Self::new()
    }
}

impl ArchiveManifest {
    #[must_use]
    pub fn new() -> Self {
        Self {
            root: PackedEntry::new_dir("/".to_owned(), "/".to_owned()),
            total_file_count: 0,
            total_folder_count: 0,
            total_size: 0,
        }
    }

    /// Adds a file or directory entry to the manifest, creating missing intermediate directories
    /// without double-counting duplicates.
    pub fn add_entry(&mut self, raw_path: &str, is_directory: bool, size: Option<u64>) {
        let segments: Vec<&str> = raw_path
            .split(['/', '\\'])
            .filter(|seg| !seg.is_empty() && *seg != ".")
            .collect();
        if segments.is_empty() {
            return;
        }

        let (dir_segments, leaf) = (
            &segments[..segments.len() - 1],
            segments[segments.len() - 1],
        );

        let mut current = &mut self.root;
        let mut prefix = String::new();
        for &seg in dir_segments {
            if !prefix.is_empty() {
                prefix.push('/');
            }
            prefix.push_str(seg);
            if !current.children.contains_key(seg) {
                current.directory_count += 1;
                self.total_folder_count += 1;
            }
            current = current
                .children
                .entry(seg.to_owned())
                .or_insert_with(|| PackedEntry::new_dir(seg.to_owned(), prefix.clone()));
        }

        if !prefix.is_empty() {
            prefix.push('/');
        }
        prefix.push_str(leaf);

        if is_directory {
            if !current.children.contains_key(leaf) {
                current.children.insert(
                    leaf.to_owned(),
                    PackedEntry::new_dir(leaf.to_owned(), prefix),
                );
                current.directory_count += 1;
                self.total_folder_count += 1;
            }
        } else {
            let file_size = size.unwrap_or(0);
            current.children.insert(
                leaf.to_owned(),
                PackedEntry::new_file(leaf.to_owned(), prefix, size),
            );
            current.directory_size = current.directory_size.saturating_add(file_size);
            current.file_count += 1;
            self.total_file_count += 1;
            self.total_size = self.total_size.saturating_add(file_size);
        }
    }

    #[must_use]
    pub const fn total_file_count(&self) -> usize {
        self.total_file_count
    }

    #[must_use]
    pub const fn total_folder_count(&self) -> usize {
        self.total_folder_count
    }

    #[must_use]
    pub const fn total_size(&self) -> u64 {
        self.total_size
    }

    #[must_use]
    pub const fn root(&self) -> &PackedEntry {
        &self.root
    }

    /// ADR-015 smart subfolder check: returns `true` when extracting into a subfolder prevents
    /// cluttering the target directory (`> 1` top-level entries or a single top-level file).
    #[must_use]
    pub fn needs_smart_subfolder(&self) -> bool {
        match self.root.children.len() {
            0 => false,
            1 => self
                .root
                .children
                .values()
                .next()
                .is_some_and(|only| !only.is_directory),
            _ => true,
        }
    }
}

/// Sanitizes an archive member path to prevent Zip-Slip / path-traversal attacks.
/// Returns `None` if the path contains NUL bytes, drive prefixes, absolute roots, or `..`.
#[must_use]
pub fn sanitize_entry_path(raw: &str) -> Option<PathBuf> {
    if raw.is_empty() || raw.contains('\0') {
        return None;
    }
    let normalized = raw.replace('\\', "/");
    if normalized.starts_with('/') {
        return None;
    }
    // Reject Windows drive prefixes like `C:` or `C:/...`
    let bytes = normalized.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return None;
    }

    let mut clean = PathBuf::new();
    for segment in normalized.split('/') {
        if segment.is_empty() || segment == "." {
            continue;
        }
        if segment == ".." {
            return None;
        }
        clean.push(segment);
    }

    // A segment like `C:x` would parse as a Windows drive prefix and escape the destination.
    let normal = clean
        .components()
        .all(|c| matches!(c, std::path::Component::Normal(_)));
    (normal && !clean.as_os_str().is_empty()).then_some(clean)
}
