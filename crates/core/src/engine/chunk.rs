use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::engine::byte_map::ByteRangeMap;

const DEFAULT_MIN_SPLIT_BYTES: u64 = 16 * 1024;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum ChunkRangeError {
    #[error("invalid chunk range: from ({from}) > to ({to})")]
    InvalidBounds { from: u64, to: u64 },
}

/// Inclusive HTTP byte range (`from..=to`) for multi-chunk range requests.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChunkRange {
    from: u64,
    to: Option<u64>,
    loaded: u64,
    valid_loaded: bool,
    range_requested: bool,
}

impl ChunkRange {
    /// Creates an unbounded, non-range request starting at byte 0 (`new ChunkRange()`).
    #[must_use]
    pub const fn unbounded() -> Self {
        Self {
            from: 0,
            to: None,
            loaded: 0,
            valid_loaded: false,
            range_requested: false,
        }
    }

    /// Creates an open-ended range request starting at `from` (`new ChunkRange(from)`).
    #[must_use]
    pub const fn open_from(from: u64) -> Self {
        Self {
            from,
            to: None,
            loaded: 0,
            valid_loaded: false,
            range_requested: true,
        }
    }

    /// Creates a bounded or open-ended range from `from` to `to` (inclusive).
    pub const fn new(from: u64, to: Option<u64>) -> Result<Self, ChunkRangeError> {
        if let Some(end) = to
            && from > end
        {
            return Err(ChunkRangeError::InvalidBounds { from, to: end });
        }
        Ok(Self {
            from,
            to,
            loaded: 0,
            valid_loaded: false,
            range_requested: true,
        })
    }

    #[must_use]
    pub const fn from(&self) -> u64 {
        self.from
    }

    #[must_use]
    pub const fn to(&self) -> Option<u64> {
        self.to
    }

    /// Returns inclusive byte length (`to - from + 1`), or `None` if unbounded.
    #[must_use]
    pub fn length(&self) -> Option<u64> {
        self.to
            .and_then(|end| end.checked_sub(self.from)?.checked_add(1))
    }

    #[must_use]
    pub const fn loaded(&self) -> u64 {
        self.loaded
    }

    pub const fn inc_loaded(&mut self, incr: u64) {
        self.loaded = self.loaded.saturating_add(incr);
    }

    /// Current write cursor (`from + loaded`).
    #[must_use]
    pub const fn position(&self) -> u64 {
        self.from.saturating_add(self.loaded)
    }

    #[must_use]
    pub const fn is_range_requested(&self) -> bool {
        self.range_requested
    }

    #[must_use]
    pub const fn is_valid_loaded(&self) -> bool {
        self.valid_loaded
    }

    pub const fn set_valid_loaded(&mut self, valid: bool) {
        self.valid_loaded = valid;
    }

    pub const fn reset(&mut self) {
        self.valid_loaded = false;
        self.loaded = 0;
    }

    /// Formats the HTTP `Range` header value (`ChunkRange.getRangeHeaderContent`).
    #[must_use]
    pub fn range_header(&self, open_end: bool) -> String {
        match self.to {
            Some(end) if !open_end => format!("bytes={}-{end}", self.from),
            _ => format!("bytes={}-", self.from),
        }
    }

    /// Returns `true` if `self` and `other` share at least one byte offset.
    #[must_use]
    pub fn overlaps(&self, other: &Self) -> bool {
        let a_end = self.to.unwrap_or(u64::MAX);
        let b_end = other.to.unwrap_or(u64::MAX);
        self.from <= b_end && other.from <= a_end
    }
}

/// Chunk failure categories for adaptive concurrency backoff.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ChunkErrorKind {
    Range,
    InvalidContent,
    InvalidResponse,
    Redirect,
    Connecting,
    Downloading,
    Abort,
    Flushing,
    NotEnoughSpaceOnDisk,
}

/// Multi-chunk batch planner with disjoint range splitting and error backoff.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ChunkScheduler {
    max_chunks: usize,
    min_split_bytes: u64,
}

impl ChunkScheduler {
    #[must_use]
    pub const fn new(max_chunks: usize) -> Self {
        Self {
            max_chunks,
            min_split_bytes: DEFAULT_MIN_SPLIT_BYTES,
        }
    }

    #[must_use]
    pub const fn with_min_split(max_chunks: usize, min_split_bytes: u64) -> Self {
        Self {
            max_chunks,
            min_split_bytes,
        }
    }

    #[must_use]
    pub const fn max_chunks(&self) -> usize {
        self.max_chunks
    }

    /// Lowers `max_chunks` to `active_chunks` on recoverable HTTP/range/connection errors.
    pub const fn reduce_max_chunks_on_error(
        &mut self,
        kind: ChunkErrorKind,
        active_chunks: usize,
    ) -> usize {
        match kind {
            ChunkErrorKind::Range
            | ChunkErrorKind::InvalidContent
            | ChunkErrorKind::InvalidResponse
            | ChunkErrorKind::Redirect
            | ChunkErrorKind::Connecting
            | ChunkErrorKind::Downloading => {
                if active_chunks < self.max_chunks {
                    self.max_chunks = active_chunks;
                }
            }
            ChunkErrorKind::Abort
            | ChunkErrorKind::Flushing
            | ChunkErrorKind::NotEnoughSpaceOnDisk => {}
        }
        self.max_chunks
    }

    /// Plans up to `max_chunks` disjoint `ChunkRange`s covering unmarked areas of `map`.
    #[must_use]
    pub fn plan_batch(&self, map: &ByteRangeMap, range_supported: bool) -> Vec<ChunkRange> {
        if self.max_chunks == 0 || map.is_complete() {
            return Vec::new();
        }
        if !range_supported {
            return vec![ChunkRange::unbounded()];
        }

        let mut areas = map.unmarked_areas();
        if areas.is_empty() {
            return Vec::new();
        }
        if map.final_size().is_none() || self.max_chunks == 1 {
            return areas.into_iter().take(1).collect();
        }

        let min_bisect = self.min_split_bytes.max(1).saturating_mul(2);
        while areas.len() < self.max_chunks {
            let Some((idx, area_len)) = areas
                .iter()
                .enumerate()
                .filter_map(|(i, r)| r.length().map(|len| (i, len)))
                .max_by_key(|&(_, len)| len)
            else {
                break;
            };
            if area_len < min_bisect {
                break;
            }
            let target = areas.remove(idx);
            let Some(end) = target.to() else {
                areas.push(target);
                break;
            };
            let mid_end = target.from() + (area_len / 2) - 1;
            if let (Ok(left), Ok(right)) = (
                ChunkRange::new(target.from(), Some(mid_end)),
                ChunkRange::new(mid_end + 1, Some(end)),
            ) {
                areas.push(left);
                areas.push(right);
            } else {
                areas.push(target);
                break;
            }
        }

        areas.sort_by_key(ChunkRange::from);
        areas.truncate(self.max_chunks);
        areas
    }
}
