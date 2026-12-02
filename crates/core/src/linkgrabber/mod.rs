pub mod deep;
pub mod extract;
pub mod filter;
pub mod naming;
pub mod rules;
pub mod service;

use std::sync::{Arc, RwLock};

use serde::{Deserialize, Serialize};

use crate::linkgrabber::naming::{FileType, ParsedFilename};

/// Special package collecting small filename-derived packages (`<= various_package_limit`).
pub const VARIOUS_PACKAGE_NAME: &str = "Various Files";

/// Special package collecting unmatched offline links.
pub const OFFLINE_PACKAGE_NAME: &str = "Offline Files";

/// Returns `true` when `name` is one of the special collector packages.
#[must_use]
pub fn is_special_package_name(name: &str) -> bool {
    name == VARIOUS_PACKAGE_NAME || name == OFFLINE_PACKAGE_NAME
}

/// Domains covered by usable multihost accounts; the core refreshes it on every account change.
pub type CoveredDomains = Arc<RwLock<Vec<String>>>;

/// `domain` covers `host` itself and any subdomain of it, case-insensitively (`x.com` covers
/// `dl.x.com`, not `notx.com`).
#[must_use]
pub fn domain_covers(domain: &str, host: &str) -> bool {
    let (host, domain) = (host.to_ascii_lowercase(), domain.to_ascii_lowercase());
    !domain.is_empty()
        && host
            .strip_suffix(&domain)
            .is_some_and(|rest| rest.is_empty() || rest.ends_with('.'))
}

/// Online availability status discovered by probing a link.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Availability {
    Online,
    Offline {
        status: Option<u16>,
    },
    #[default]
    Unknown,
}

/// Unconfirmed link staged in `LinkGrabber`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GrabbedLink {
    pub url: String,
    pub host: String,
    pub filename: String,
    pub file_size: Option<u64>,
    pub file_type: FileType,
    #[serde(default)]
    pub availability: Availability,
    pub desired_package: Option<String>,
    pub download_folder: Option<String>,
    pub auto_extract: Option<bool>,
    pub enabled: bool,
    pub priority: i8,
    /// Archive passwords from the source container (package + link level).
    #[serde(default)]
    pub passwords: Vec<String>,
    /// True when the package or folder was set explicitly (decrypter, container, or rule),
    /// bypassing `"Various Files"` and `"Offline Files"`.
    #[serde(default)]
    pub ignore_special_packages: bool,
}

impl GrabbedLink {
    /// Creates a `GrabbedLink` with `file_type` inferred from `filename`.
    #[must_use]
    pub fn new(url: String, host: String, filename: String) -> Self {
        let parsed = ParsedFilename::parse(&filename);
        Self {
            url,
            host,
            filename,
            file_size: None,
            file_type: parsed.file_type(),
            availability: Availability::Unknown,
            desired_package: None,
            download_folder: None,
            auto_extract: None,
            enabled: true,
            priority: 0,
            passwords: Vec::new(),
            ignore_special_packages: false,
        }
    }
}

/// Staged package grouping grabbed links before adding to the download queue.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GrabbedPackage {
    pub name: String,
    pub download_folder: String,
    pub links: Vec<GrabbedLink>,
}

#[cfg(test)]
mod tests {
    use super::domain_covers;

    #[test]
    fn domain_covers_matches_host_and_subdomains_only() {
        assert!(domain_covers("covered.test", "covered.test"));
        assert!(domain_covers("covered.test", "www.covered.test"));
        assert!(domain_covers("Covered.Test", "DL.covered.TEST"));
        assert!(!domain_covers("covered.test", "notcovered.test"));
        assert!(!domain_covers("covered.test", "covered.test.evil"));
        assert!(!domain_covers("", "covered.test"));
    }
}
