use std::ffi::OsString;
use std::io;
use std::path::{Path, PathBuf};

use crate::storage::CollisionPolicy;

const FALLBACK_FILENAME: &str = "download.bin";

/// Resolved filesystem paths for a download target before starting transfer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DestinationPlan {
    WriteTo {
        final_path: PathBuf,
        part_path: PathBuf,
    },
    SkipExisting {
        existing_path: PathBuf,
    },
}

/// Appends `.part` to the target file path (`<filename>.part`, ADR-014).
#[must_use]
pub fn part_path_for(final_path: &Path) -> PathBuf {
    let mut os = OsString::from(final_path.as_os_str());
    os.push(".part");
    PathBuf::from(os)
}

/// Resolves the destination path inside `dir` according to `policy` (ADR-014).
pub fn resolve_destination(
    dir: &Path,
    filename: &str,
    policy: CollisionPolicy,
) -> io::Result<DestinationPlan> {
    std::fs::create_dir_all(dir)?;
    let safe_name = sanitize_basename(filename);
    let candidate = dir.join(&safe_name);

    match policy {
        CollisionPolicy::Overwrite => Ok(DestinationPlan::WriteTo {
            part_path: part_path_for(&candidate),
            final_path: candidate,
        }),
        CollisionPolicy::Skip => {
            if candidate.exists() {
                Ok(DestinationPlan::SkipExisting {
                    existing_path: candidate,
                })
            } else {
                Ok(DestinationPlan::WriteTo {
                    part_path: part_path_for(&candidate),
                    final_path: candidate,
                })
            }
        }
        CollisionPolicy::AutoRename => {
            let final_path = next_available_path(dir, &safe_name);
            Ok(DestinationPlan::WriteTo {
                part_path: part_path_for(&final_path),
                final_path,
            })
        }
    }
}

/// Atomically renames `<filename>.part` to the final destination path, handling Windows
/// destination-exists semantics according to `policy`.
pub fn finalize_part_file(
    part_path: &Path,
    final_path: &Path,
    policy: CollisionPolicy,
) -> io::Result<PathBuf> {
    match policy {
        CollisionPolicy::Overwrite => {
            if final_path.exists() {
                match std::fs::remove_file(final_path) {
                    Ok(()) => {}
                    Err(err) if err.kind() == io::ErrorKind::NotFound => {}
                    Err(err) => return Err(err),
                }
            }
            std::fs::rename(part_path, final_path)?;
            Ok(final_path.to_path_buf())
        }
        CollisionPolicy::Skip => {
            if final_path.exists() {
                return Err(io::Error::new(
                    io::ErrorKind::AlreadyExists,
                    format!("destination already exists: {}", final_path.display()),
                ));
            }
            std::fs::rename(part_path, final_path)?;
            Ok(final_path.to_path_buf())
        }
        CollisionPolicy::AutoRename => {
            let target = if final_path.exists() {
                let dir = final_path.parent().unwrap_or_else(|| Path::new("."));
                let name = final_path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or(FALLBACK_FILENAME);
                next_available_path(dir, name)
            } else {
                final_path.to_path_buf()
            };
            std::fs::rename(part_path, &target)?;
            Ok(target)
        }
    }
}

fn sanitize_basename(raw: &str) -> String {
    let trimmed = raw.trim();
    let base = Path::new(trimmed)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .trim();
    if base.is_empty() || base == "." || base == ".." {
        return FALLBACK_FILENAME.to_owned();
    }
    let cleaned: String = base
        .chars()
        .map(|c| {
            if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .collect();
    if cleaned.trim_matches('.').is_empty() {
        FALLBACK_FILENAME.to_owned()
    } else {
        cleaned
    }
}

fn next_available_path(dir: &Path, filename: &str) -> PathBuf {
    let initial = dir.join(filename);
    if !initial.exists() {
        return initial;
    }

    let path = Path::new(filename);
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(filename);
    let ext = path.extension().and_then(|e| e.to_str());

    for n in 1u64.. {
        let candidate_name = match ext {
            Some(ext) if !ext.is_empty() => format!("{stem} ({n}).{ext}"),
            _ => format!("{stem} ({n})"),
        };
        let candidate = dir.join(candidate_name);
        if !candidate.exists() {
            return candidate;
        }
    }
    initial
}
