pub mod extract;
pub mod filter;
pub mod naming;
pub mod rules;

use serde::{Deserialize, Serialize};

use crate::linkgrabber::naming::{FileType, ParsedFilename};

/// Unconfirmed link staged in `LinkGrabber` (`svn_trunk/src/jd/controlling/linkcrawler/CrawledLink.java`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GrabbedLink {
    pub url: String,
    pub host: String,
    pub filename: String,
    pub file_size: Option<u64>,
    pub file_type: FileType,
    pub desired_package: Option<String>,
    pub download_folder: Option<String>,
    pub auto_extract: Option<bool>,
    pub enabled: bool,
    pub priority: i8,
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
            desired_package: None,
            download_folder: None,
            auto_extract: None,
            enabled: true,
            priority: 0,
        }
    }
}

/// Staged package grouping grabbed links before adding to the download queue
/// (`svn_trunk/src/jd/controlling/linkcrawler/CrawledPackage.java`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GrabbedPackage {
    pub name: String,
    pub download_folder: String,
    pub links: Vec<GrabbedLink>,
}
