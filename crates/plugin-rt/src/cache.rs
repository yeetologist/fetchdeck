use std::collections::HashMap;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use regex::{RegexSet, RegexSetBuilder};
use serde::{Deserialize, Serialize};

use crate::{PluginKind, PluginManifest};

const CACHE_SCHEMA: u32 = 1;
const REGEX_SET_SIZE_LIMIT: usize = 64 * 1024 * 1024;

#[derive(Debug, Default, Serialize, Deserialize)]
pub(crate) struct ManifestCache {
    schema: u32,
    host_api: u32,
    entries: HashMap<String, CachedEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct CachedEntry {
    pub(crate) modified_secs: u64,
    pub(crate) modified_nanos: u32,
    pub(crate) size: u64,
    pub(crate) manifest: PluginManifest,
}

pub(crate) fn file_stamp(modified: SystemTime) -> (u64, u32) {
    modified
        .duration_since(UNIX_EPOCH)
        .map_or((0, 0), |d| (d.as_secs(), d.subsec_nanos()))
}

impl ManifestCache {
    pub(crate) fn load(path: &Path) -> Self {
        let Ok(bytes) = std::fs::read(path) else {
            return Self::empty();
        };
        match serde_json::from_slice::<Self>(&bytes) {
            Ok(cache) if cache.schema == CACHE_SCHEMA && cache.host_api == crate::HOST_API => cache,
            _ => Self::empty(),
        }
    }

    pub(crate) fn empty() -> Self {
        Self {
            schema: CACHE_SCHEMA,
            host_api: crate::HOST_API,
            entries: HashMap::new(),
        }
    }

    pub(crate) fn get(&self, key: &str, modified: SystemTime, size: u64) -> Option<PluginManifest> {
        let (secs, nanos) = file_stamp(modified);
        let entry = self.entries.get(key)?;
        if entry.modified_secs == secs && entry.modified_nanos == nanos && entry.size == size {
            Some(entry.manifest.clone())
        } else {
            None
        }
    }

    pub(crate) fn insert(
        &mut self,
        key: String,
        modified: SystemTime,
        size: u64,
        manifest: PluginManifest,
    ) {
        let (modified_secs, modified_nanos) = file_stamp(modified);
        self.entries.insert(
            key,
            CachedEntry {
                modified_secs,
                modified_nanos,
                size,
                manifest,
            },
        );
    }

    pub(crate) fn save(&self, path: &Path) {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let Ok(bytes) = serde_json::to_vec(self) else {
            return;
        };
        let tmp = path.with_extension("tmp");
        if std::fs::write(&tmp, bytes).is_ok()
            && let Err(err) = std::fs::rename(&tmp, path)
        {
            let _ = std::fs::remove_file(&tmp);
            tracing::debug!(path = %path.display(), %err, "failed to persist plugin manifest cache");
        }
    }
}

/// Fast URL-to-plugin candidate index for a single `PluginKind`.
pub(crate) struct KindIndex {
    set: Option<RegexSet>,
    pattern_to_plugin: Vec<usize>,
    plugin_indices: Vec<usize>,
}

impl KindIndex {
    pub(crate) fn build(manifests: &[&PluginManifest], kind: PluginKind) -> Self {
        let mut patterns: Vec<&str> = Vec::new();
        let mut pattern_to_plugin = Vec::new();
        let mut plugin_indices = Vec::new();
        for (idx, manifest) in manifests.iter().enumerate() {
            if manifest.kind != kind {
                continue;
            }
            plugin_indices.push(idx);
            for pat in &manifest.url_patterns {
                patterns.push(pat.as_str());
                pattern_to_plugin.push(idx);
            }
        }
        let set = if patterns.is_empty() {
            None
        } else {
            RegexSetBuilder::new(&patterns)
                .size_limit(REGEX_SET_SIZE_LIMIT)
                .dfa_size_limit(REGEX_SET_SIZE_LIMIT)
                .build()
                .ok()
        };
        Self {
            set,
            pattern_to_plugin,
            plugin_indices,
        }
    }

    /// Returns candidate plugin indices in ascending order (matching registration priority).
    pub(crate) fn candidate_indices<F>(&self, url: &str, fallback_match: F) -> Vec<usize>
    where
        F: Fn(usize) -> bool,
    {
        if let Some(set) = &self.set {
            let mut hits: Vec<usize> = set
                .matches(url)
                .into_iter()
                .filter_map(|pat_idx| self.pattern_to_plugin.get(pat_idx).copied())
                .collect();
            hits.sort_unstable();
            hits.dedup();
            hits
        } else {
            self.plugin_indices
                .iter()
                .copied()
                .filter(|&idx| fallback_match(idx))
                .collect()
        }
    }
}
