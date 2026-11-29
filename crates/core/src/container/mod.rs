pub mod ccf;
pub mod dlc;
pub mod rsdf;

use std::path::Path;

use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::crypto::CryptoError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ContainerKind {
    Dlc,
    Ccf,
    Rsdf,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ContainerHeader {
    pub generator_app: Option<String>,
    pub generator_version: Option<String>,
    pub generator_url: Option<String>,
    pub tribute: Option<String>,
    pub dlc_xml_version: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ContainerLink {
    pub url: String,
    pub filename: Option<String>,
    pub size: Option<u64>,
    pub passwords: Vec<String>,
    pub comment: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ContainerPackage {
    pub name: Option<String>,
    pub comment: Option<String>,
    pub category: Option<String>,
    pub passwords: Vec<String>,
    pub links: Vec<ContainerLink>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ContainerDocument {
    pub kind: ContainerKind,
    pub header: Option<ContainerHeader>,
    pub packages: Vec<ContainerPackage>,
}

impl ContainerDocument {
    /// Returns all link URLs flattened across packages in document order.
    #[must_use]
    pub fn all_urls(&self) -> Vec<&str> {
        self.packages
            .iter()
            .flat_map(|pkg| pkg.links.iter().map(|link| link.url.as_str()))
            .collect()
    }
}

#[derive(Debug, Error)]
pub enum ContainerError {
    #[error("crypto error: {0}")]
    Crypto(#[from] CryptoError),
    #[error("invalid container format: {0}")]
    InvalidFormat(String),
    #[error("key resolution failed: {0}")]
    KeyResolution(String),
    #[error("container XML parse error: {0}")]
    XmlParse(String),
    #[error("no links found in container")]
    NoLinksFound,
}

/// Detects supported container format from file extension (case-insensitive).
#[must_use]
pub fn detect_kind_by_extension(path: &Path) -> Option<ContainerKind> {
    let ext = path.extension()?.to_str()?;
    if ext.eq_ignore_ascii_case("dlc") {
        Some(ContainerKind::Dlc)
    } else if ext.eq_ignore_ascii_case("ccf") {
        Some(ContainerKind::Ccf)
    } else if ext.eq_ignore_ascii_case("rsdf") {
        Some(ContainerKind::Rsdf)
    } else {
        None
    }
}
