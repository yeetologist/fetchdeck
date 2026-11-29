pub mod extract;
pub mod filter;
pub mod naming;
pub mod rules;
pub mod service;

use serde::{Deserialize, Serialize};

use crate::linkgrabber::naming::{FileType, ParsedFilename};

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
