pub mod deep;
pub mod extract;
pub mod filter;
pub mod naming;
pub mod rules;
pub mod service;

use std::sync::{Arc, RwLock};

use serde::{Deserialize, Serialize};

use crate::linkgrabber::naming::{FileType, ParsedFilename};

pub const VARIOUS_PACKAGE_NAME: &str = "Various Files";

pub const OFFLINE_PACKAGE_NAME: &str = "Offline Files";

#[must_use]
pub fn is_special_package_name(name: &str) -> bool {
    name == VARIOUS_PACKAGE_NAME || name == OFFLINE_PACKAGE_NAME
}

pub type CoveredDomains = Arc<RwLock<Vec<String>>>;

#[must_use]
pub fn domain_covers(domain: &str, host: &str) -> bool {
    let (host, domain) = (host.to_ascii_lowercase(), domain.to_ascii_lowercase());
    !domain.is_empty()
        && host
            .strip_suffix(&domain)
            .is_some_and(|rest| rest.is_empty() || rest.ends_with('.'))
}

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
    #[serde(default)]
    pub passwords: Vec<String>,
    #[serde(default)]
    pub ignore_special_packages: bool,
}

impl GrabbedLink {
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
