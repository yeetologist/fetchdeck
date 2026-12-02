use std::ffi::OsString;
use std::io;
use std::path::{Path, PathBuf};

use crate::storage::CollisionPolicy;

const FALLBACK_FILENAME: &str = "download.bin";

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

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RelocateOutcome {
    Moved(PathBuf),
    SkippedMissing,
    SkippedExisting,
}

#[must_use]
pub fn part_path_for(final_path: &Path) -> PathBuf {
    let mut os = OsString::from(final_path.as_os_str());
    os.push(".part");
    PathBuf::from(os)
}

#[must_use]
pub fn hls_sidecar_path_for(part_path: &Path) -> PathBuf {
    let mut os = OsString::from(part_path.as_os_str());
    os.push(".hls");
    PathBuf::from(os)
}

pub fn relocate_file(
    src: &Path,
    dest_dir: &Path,
    filename: &str,
    policy: CollisionPolicy,
) -> io::Result<RelocateOutcome> {
    if !src.exists() {
        return Ok(RelocateOutcome::SkippedMissing);
    }
    let safe_name = sanitize_basename(filename);
    let candidate = dest_dir.join(&safe_name);
    if same_location(src, &candidate) {
        return Ok(RelocateOutcome::Moved(candidate));
    }
    std::fs::create_dir_all(dest_dir)?;
    let target = match policy {
        CollisionPolicy::Overwrite => {
            remove_if_exists(&candidate)?;
            candidate
        }
        CollisionPolicy::Skip => {
            if candidate.exists() {
                return Ok(RelocateOutcome::SkippedExisting);
            }
            candidate
        }
        CollisionPolicy::AutoRename => {
            if candidate.exists() {
                next_available_path(dest_dir, &safe_name)
            } else {
                candidate
            }
        }
    };
    move_file_with_fallback(src, &target)?;
    Ok(RelocateOutcome::Moved(target))
}

pub fn relocate_part_file(
    old_dir: &Path,
    dest_dir: &Path,
    old_filename: &str,
    new_filename: &str,
    policy: CollisionPolicy,
) -> io::Result<RelocateOutcome> {
    let old_part = part_path_for(&old_dir.join(sanitize_basename(old_filename)));
    if !old_part.exists() {
        return Ok(RelocateOutcome::SkippedMissing);
    }
    let safe_name = sanitize_basename(new_filename);
    let candidate_final = dest_dir.join(&safe_name);
    let candidate_part = part_path_for(&candidate_final);
    if same_location(&old_part, &candidate_part) {
        return Ok(RelocateOutcome::Moved(candidate_final));
    }
    std::fs::create_dir_all(dest_dir)?;
    let target_final = match policy {
        CollisionPolicy::Overwrite => {
            remove_if_exists(&candidate_part)?;
            remove_if_exists(&hls_sidecar_path_for(&candidate_part))?;
            candidate_final
        }
        CollisionPolicy::Skip => {
            if part_slot_taken(&candidate_final) {
                return Ok(RelocateOutcome::SkippedExisting);
            }
            candidate_final
        }
        CollisionPolicy::AutoRename => {
            if part_slot_taken(&candidate_final) {
                next_available_part_path(dest_dir, &safe_name)
            } else {
                candidate_final
            }
        }
    };
    let target_part = part_path_for(&target_final);
    move_file_with_fallback(&old_part, &target_part)?;
    let old_sidecar = hls_sidecar_path_for(&old_part);
    if old_sidecar.exists() {
        let target_sidecar = hls_sidecar_path_for(&target_part);
        remove_if_exists(&target_sidecar)?;
        move_file_with_fallback(&old_sidecar, &target_sidecar)?;
    }
    Ok(RelocateOutcome::Moved(target_final))
}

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

fn part_slot_taken(final_path: &Path) -> bool {
    final_path.exists() || part_path_for(final_path).exists()
}

fn next_available_part_path(dir: &Path, filename: &str) -> PathBuf {
    let initial = dir.join(filename);
    if !part_slot_taken(&initial) {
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
        if !part_slot_taken(&candidate) {
            return candidate;
        }
    }
    initial
}

fn same_location(a: &Path, b: &Path) -> bool {
    if a == b {
        return true;
    }
    matches!(
        (std::fs::canonicalize(a), std::fs::canonicalize(b)),
        (Ok(left), Ok(right)) if left == right
    )
}

fn remove_if_exists(path: &Path) -> io::Result<()> {
    match std::fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(err),
    }
}

fn move_file_with_fallback(src: &Path, dst: &Path) -> io::Result<()> {
    match std::fs::rename(src, dst) {
        Ok(()) => Ok(()),
        Err(err)
            if err.kind() == io::ErrorKind::CrossesDevices || err.raw_os_error() == Some(17) =>
        {
            std::fs::copy(src, dst)?;
            std::fs::remove_file(src)?;
            Ok(())
        }
        Err(err) => Err(err),
    }
}
