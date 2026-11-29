use std::cmp::Ordering;

use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::engine::byte_map::ByteRangeMap;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum ChunkRangeError {
    #[error("invalid chunk range: from ({from}) > to ({to})")]
    InvalidBounds { from: u64, to: u64 },
}

/// Inclusive HTTP byte range (`from..=to`) matching `svn_trunk/src/jd/plugins/download/raf/ChunkRange.java`.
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

/// Chunk failure categories matching `HTTPChunk.ERROR`.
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

/// Tuning knobs for `ChunkScheduler` (`MaxJumpStrategy.java`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChunkSchedulerConfig {
    pub max_chunks: usize,
    pub max_jump_length: u64,
    pub min_chunk_split_size: u64,
    pub initial_min_chunk_size: u64,
}

impl Default for ChunkSchedulerConfig {
    fn default() -> Self {
        Self {
            max_chunks: 8,
            max_jump_length: 10 * 1024 * 1024,
            min_chunk_split_size: 256 * 1024,
            initial_min_chunk_size: 10 * 1024 * 1024,
        }
    }
}

/// Adaptive multi-chunk planner mirroring `svn_trunk/src/jd/plugins/download/raf/MaxJumpStrategy.java`.
#[derive(Debug, Clone)]
pub struct ChunkScheduler {
    config: ChunkSchedulerConfig,
}

impl ChunkScheduler {
    #[must_use]
    pub const fn new(config: ChunkSchedulerConfig) -> Self {
        Self { config }
    }

    #[must_use]
    pub const fn config(&self) -> ChunkSchedulerConfig {
        self.config
    }

    /// Lowers `max_chunks` to `active_chunks` on recoverable HTTP/range/connection errors
    /// (`MaxJumpStrategy.processFinishedChunks`).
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
                if active_chunks < self.config.max_chunks {
                    self.config.max_chunks = active_chunks;
                }
            }
            ChunkErrorKind::Abort
            | ChunkErrorKind::Flushing
            | ChunkErrorKind::NotEnoughSpaceOnDisk => {}
        }
        self.config.max_chunks
    }

    /// Plans the next `ChunkRange` to assign, or `None` if concurrency is saturated or no
    /// splittable unmarked area remains.
    #[must_use]
    pub fn plan_next_chunk(
        &self,
        map: &ByteRangeMap,
        active_chunks: &[ChunkRange],
        range_supported: bool,
    ) -> Option<ChunkRange> {
        if self.config.max_chunks == 0 || active_chunks.len() >= self.config.max_chunks {
            return None;
        }

        let mut unmarked = map.unmarked_areas();
        if unmarked.is_empty() {
            return None;
        }

        if !range_supported {
            return active_chunks.is_empty().then(ChunkRange::unbounded);
        }

        let Some(final_size) = map.final_size() else {
            return active_chunks
                .is_empty()
                .then(|| ChunkRange::open_from(unmarked[0].from()));
        };

        // Sort largest unmarked area first; tie-break by lowest `from` for determinism.
        unmarked.sort_by(|a, b| {
            b.length()
                .cmp(&a.length())
                .then_with(|| match a.from().cmp(&b.from()) {
                    Ordering::Equal => Ordering::Equal,
                    ord => ord,
                })
        });

        let max_jump = self.config.max_jump_length.max(1);
        let min_split = self.config.min_chunk_split_size.max(1);
        let mut min_chunk_size = self.config.initial_min_chunk_size.max(min_split);
        let mut chunk_jump_position: u64 = 0;

        loop {
            let mut skipped_for_size = false;
            for area in &unmarked {
                if area.from() > chunk_jump_position {
                    continue;
                }
                let area_len = area.length()?;
                let has_active = active_chunks.iter().any(|active| active.overlaps(area));
                if !has_active {
                    return Some(area.clone());
                }

                let bounded_size = chunk_jump_position.saturating_add(max_jump).min(area_len);
                let new_chunk_size = bounded_size / 2;
                if new_chunk_size <= min_chunk_size {
                    skipped_for_size = true;
                    continue;
                }
                let split_offset = area.from().saturating_add(max_jump.min(new_chunk_size));
                if let Ok(next) = ChunkRange::new(split_offset, area.to()) {
                    return Some(next);
                }
            }

            chunk_jump_position = chunk_jump_position.saturating_add(max_jump);
            if chunk_jump_position >= final_size {
                if skipped_for_size && min_chunk_size > min_split {
                    min_chunk_size = (min_chunk_size / 2).max(min_split);
                    chunk_jump_position = 0;
                } else {
                    return None;
                }
            }
        }
    }
}
