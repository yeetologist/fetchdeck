use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::engine::chunk::ChunkRange;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum ByteMapError {
    #[error("marked byte length must be greater than zero")]
    ZeroLength,
    #[error("byte range overflows u64")]
    RangeOverflow,
    #[error("mark end ({end_exclusive}) exceeds final size ({final_size})")]
    ExceedsFinalSize { final_size: u64, end_exclusive: u64 },
}

/// Contiguous marked byte span `[begin, begin + length - 1]`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct ByteSpan {
    pub begin: u64,
    pub length: u64,
}

impl ByteSpan {
    /// Inclusive end byte offset (`begin + length - 1`).
    #[must_use]
    pub const fn end(&self) -> u64 {
        self.begin.saturating_add(self.length).saturating_sub(1)
    }

    /// Exclusive end byte offset (`begin + length`).
    #[must_use]
    pub const fn end_exclusive(&self) -> u64 {
        self.begin.saturating_add(self.length)
    }
}

/// Result of marking a byte interval in `ByteRangeMap`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MarkOutcome {
    pub newly_marked: u64,
    pub overlapped: u64,
}

impl MarkOutcome {
    #[must_use]
    pub const fn is_overlapping(&self) -> bool {
        self.overlapped > 0
    }
}

/// Serializable checkpoint for `turso` SQLite persistence (ADR-014).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ByteRangeSnapshot {
    pub final_size: Option<u64>,
    pub marked_areas: Vec<(u64, u64)>,
}

/// Sorted, non-overlapping, non-adjacent byte-interval map for multi-chunk download resume.
/// Ports `svn_trunk/src/jd/plugins/download/raf/FileBytesMap.java` while fixing bidirectional
/// prefix-merge and leading-gap invariants.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ByteRangeMap {
    spans: Vec<ByteSpan>,
    final_size: Option<u64>,
    marked_bytes: u64,
}

impl ByteRangeMap {
    #[must_use]
    pub const fn new() -> Self {
        Self {
            spans: Vec::new(),
            final_size: None,
            marked_bytes: 0,
        }
    }

    #[must_use]
    pub const fn with_final_size(final_size: u64) -> Self {
        Self {
            spans: Vec::new(),
            final_size: Some(final_size),
            marked_bytes: 0,
        }
    }

    pub fn from_snapshot(snapshot: &ByteRangeSnapshot) -> Result<Self, ByteMapError> {
        let mut map = Self {
            spans: Vec::with_capacity(snapshot.marked_areas.len()),
            final_size: snapshot.final_size,
            marked_bytes: 0,
        };
        for &(begin, length) in &snapshot.marked_areas {
            map.mark(begin, length)?;
        }
        Ok(map)
    }

    #[must_use]
    pub fn snapshot(&self) -> ByteRangeSnapshot {
        ByteRangeSnapshot {
            final_size: self.final_size,
            marked_areas: self.spans.iter().map(|s| (s.begin, s.length)).collect(),
        }
    }

    pub const fn set_final_size(&mut self, final_size: Option<u64>) {
        self.final_size = final_size;
    }

    #[must_use]
    pub const fn final_size(&self) -> Option<u64> {
        self.final_size
    }

    pub fn reset(&mut self) {
        self.spans.clear();
        self.marked_bytes = 0;
        self.final_size = None;
    }

    #[must_use]
    pub fn spans(&self) -> &[ByteSpan] {
        &self.spans
    }

    #[must_use]
    pub const fn marked_bytes(&self) -> u64 {
        self.marked_bytes
    }

    /// Returns known total file size: `final_size` if set, otherwise highest marked exclusive end.
    #[must_use]
    pub fn known_size(&self) -> Option<u64> {
        if let Some(size) = self.final_size {
            return Some(size);
        }
        self.spans.last().map(ByteSpan::end_exclusive)
    }

    #[must_use]
    pub fn unmarked_bytes(&self) -> Option<u64> {
        self.known_size()
            .map(|size| size.saturating_sub(self.marked_bytes))
    }

    #[must_use]
    pub const fn is_complete(&self) -> bool {
        matches!(self.final_size, Some(size) if self.marked_bytes == size)
    }

    /// Returns how many contiguous leading bytes in `[begin, begin + length)` are already marked
    /// (`FileBytesMap.skippable`).
    #[must_use]
    pub fn skippable(&self, begin: u64, length: u64) -> u64 {
        if length == 0 {
            return 0;
        }
        let req_end = begin.saturating_add(length).saturating_sub(1);
        for span in &self.spans {
            if begin >= span.begin && begin <= span.end() {
                if req_end <= span.end() {
                    return length;
                }
                return span.end() - begin + 1;
            }
            if span.begin > begin {
                break;
            }
        }
        0
    }

    /// Marks `[begin, begin + length)` as downloaded, merging overlapping and adjacent spans
    /// in both directions.
    pub fn mark(&mut self, begin: u64, length: u64) -> Result<MarkOutcome, ByteMapError> {
        if length == 0 {
            return Err(ByteMapError::ZeroLength);
        }
        let end_exclusive = begin
            .checked_add(length)
            .ok_or(ByteMapError::RangeOverflow)?;
        if let Some(final_size) = self.final_size
            && end_exclusive > final_size
        {
            return Err(ByteMapError::ExceedsFinalSize {
                final_size,
                end_exclusive,
            });
        }

        let mut merged_begin = begin;
        let mut merged_end_excl = end_exclusive;
        let mut overlapped: u64 = 0;

        let mut next_spans = Vec::with_capacity(self.spans.len() + 1);
        let mut inserted = false;

        for span in self.spans.drain(..) {
            let span_end_excl = span.end_exclusive();
            if span_end_excl < merged_begin {
                next_spans.push(span);
            } else if span.begin > merged_end_excl {
                if !inserted {
                    next_spans.push(ByteSpan {
                        begin: merged_begin,
                        length: merged_end_excl - merged_begin,
                    });
                    inserted = true;
                }
                next_spans.push(span);
            } else {
                // Overlapping or directly adjacent with `[merged_begin, merged_end_excl)`.
                let overlap_start = begin.max(span.begin);
                let overlap_end = end_exclusive.min(span_end_excl);
                if overlap_end > overlap_start {
                    overlapped = overlapped.saturating_add(overlap_end - overlap_start);
                }
                merged_begin = merged_begin.min(span.begin);
                merged_end_excl = merged_end_excl.max(span_end_excl);
            }
        }

        if !inserted {
            next_spans.push(ByteSpan {
                begin: merged_begin,
                length: merged_end_excl - merged_begin,
            });
        }

        let newly_marked = length.saturating_sub(overlapped);
        self.spans = next_spans;
        self.marked_bytes = self.marked_bytes.saturating_add(newly_marked);

        Ok(MarkOutcome {
            newly_marked,
            overlapped,
        })
    }

    /// Returns all unmarked byte ranges in ascending offset order (`FileBytesMap.getUnMarkedAreas`),
    /// including any leading gap `[0, spans[0].begin - 1]` when the first span starts past byte 0.
    #[must_use]
    pub fn unmarked_areas(&self) -> Vec<ChunkRange> {
        let mut ret = Vec::new();
        if self.spans.is_empty() {
            match self.final_size {
                Some(0) => return ret,
                Some(size) => {
                    if let Ok(range) = ChunkRange::new(0, Some(size - 1)) {
                        ret.push(range);
                    }
                }
                None => ret.push(ChunkRange::open_from(0)),
            }
            return ret;
        }

        if let Some(first) = self.spans.first()
            && first.begin > 0
            && let Ok(range) = ChunkRange::new(0, Some(first.begin - 1))
        {
            ret.push(range);
        }

        for pair in self.spans.windows(2) {
            let gap_begin = pair[0].end_exclusive();
            let gap_end = pair[1].begin - 1;
            if gap_begin <= gap_end
                && let Ok(range) = ChunkRange::new(gap_begin, Some(gap_end))
            {
                ret.push(range);
            }
        }

        if let Some(last) = self.spans.last() {
            let tail_begin = last.end_exclusive();
            match self.final_size {
                Some(size) if tail_begin < size => {
                    if let Ok(range) = ChunkRange::new(tail_begin, Some(size - 1)) {
                        ret.push(range);
                    }
                }
                Some(_) => {}
                None => ret.push(ChunkRange::open_from(tail_begin)),
            }
        }

        ret
    }
}
