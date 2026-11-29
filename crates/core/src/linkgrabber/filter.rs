use regex::Regex;
use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::linkgrabber::naming::{FileType, ParsedFilename};

#[derive(Debug, Error)]
pub enum FilterError {
    #[error("invalid filter regex `{pattern}`: {source}")]
    InvalidRegex {
        pattern: String,
        #[source]
        source: regex::Error,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SizeMatchType {
    Between,
    NotBetween,
}

/// File-size range filter.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FilesizeFilter {
    pub enabled: bool,
    pub from: u64,
    pub to: u64,
    pub match_type: SizeMatchType,
}

impl FilesizeFilter {
    #[must_use]
    pub const fn matches(&self, download_size: u64) -> bool {
        match self.match_type {
            SizeMatchType::Between => self.from <= download_size && download_size <= self.to,
            SizeMatchType::NotBetween => download_size < self.from || download_size > self.to,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FiletypeMatchType {
    Is,
    IsNot,
}

/// File-type & custom-extension filter.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FiletypeFilter {
    pub enabled: bool,
    pub types: Vec<FileType>,
    pub custom_extensions: Vec<String>,
    pub match_type: FiletypeMatchType,
}

impl FiletypeFilter {
    #[must_use]
    pub fn matches(&self, file_type: FileType, filename: &str) -> bool {
        let mut matched = self.types.contains(&file_type);
        if !matched && !self.custom_extensions.is_empty() {
            let parsed = ParsedFilename::parse(filename);
            if let Some(ext) = parsed.extension() {
                let clean_ext = ext.trim_start_matches('.');
                matched = self.custom_extensions.iter().any(|custom| {
                    custom
                        .trim_start_matches('.')
                        .eq_ignore_ascii_case(clean_ext)
                });
            }
        }
        match self.match_type {
            FiletypeMatchType::Is => matched,
            FiletypeMatchType::IsNot => !matched,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RegexMatchType {
    Contains,
    Equals,
    ContainsNot,
    EqualsNot,
}

/// Wildcard or regex string filter.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RegexFilter {
    pub enabled: bool,
    pub pattern: String,
    pub use_regex: bool,
    pub match_type: RegexMatchType,
}

/// Compiled representation of `RegexFilter`.
#[derive(Debug, Clone)]
pub struct CompiledRegexFilter {
    regex: Regex,
    match_type: RegexMatchType,
}

impl CompiledRegexFilter {
    pub fn compile(filter: &RegexFilter) -> Result<Self, FilterError> {
        let body = if filter.use_regex {
            filter.pattern.clone()
        } else {
            regex::escape(&filter.pattern).replace(r"\*", ".*")
        };

        let full_pattern = match filter.match_type {
            RegexMatchType::Contains | RegexMatchType::ContainsNot => format!("(?i){body}"),
            RegexMatchType::Equals | RegexMatchType::EqualsNot => format!("(?i)^(?:{body})$"),
        };

        let regex = Regex::new(&full_pattern).map_err(|source| FilterError::InvalidRegex {
            pattern: filter.pattern.clone(),
            source,
        })?;

        Ok(Self {
            regex,
            match_type: filter.match_type,
        })
    }

    #[must_use]
    pub fn matches(&self, input: &str) -> bool {
        let is_match = self.regex.is_match(input);
        match self.match_type {
            RegexMatchType::Contains | RegexMatchType::Equals => is_match,
            RegexMatchType::ContainsNot | RegexMatchType::EqualsNot => !is_match,
        }
    }

    /// Returns regex capture groups when this filter matches positively.
    #[must_use]
    pub fn capture_groups(&self, input: &str) -> Option<Vec<String>> {
        match self.match_type {
            RegexMatchType::Contains | RegexMatchType::Equals => {
                self.regex.captures(input).map(|c| {
                    (0..c.len())
                        .map(|idx| {
                            c.get(idx)
                                .map_or_else(String::new, |m| m.as_str().to_owned())
                        })
                        .collect()
                })
            }
            RegexMatchType::ContainsNot | RegexMatchType::EqualsNot => None,
        }
    }
}

/// Link properties evaluated against filter & Packagizer rules.
#[derive(Debug, Clone, Copy)]
pub struct FilterContext<'a> {
    pub url: &'a str,
    pub host: &'a str,
    pub filename: &'a str,
    pub file_size: Option<u64>,
    pub file_type: FileType,
}

/// Shared compiled match criteria used by both `LinkFilterEngine` and `PackageRuleEngine`.
#[derive(Debug, Clone)]
pub(crate) struct CompiledRuleCriteria {
    filename: Option<CompiledRegexFilter>,
    hoster: Option<CompiledRegexFilter>,
    url: Option<CompiledRegexFilter>,
    filesize: Option<FilesizeFilter>,
    filetype: Option<FiletypeFilter>,
}

impl CompiledRuleCriteria {
    pub(crate) fn compile(
        filename: Option<&RegexFilter>,
        hoster: Option<&RegexFilter>,
        url: Option<&RegexFilter>,
        filesize: Option<&FilesizeFilter>,
        filetype: Option<&FiletypeFilter>,
    ) -> Result<Self, FilterError> {
        Ok(Self {
            filename: filename
                .filter(|f| f.enabled)
                .map(CompiledRegexFilter::compile)
                .transpose()?,
            hoster: hoster
                .filter(|f| f.enabled)
                .map(CompiledRegexFilter::compile)
                .transpose()?,
            url: url
                .filter(|f| f.enabled)
                .map(CompiledRegexFilter::compile)
                .transpose()?,
            filesize: filesize.filter(|f| f.enabled).cloned(),
            filetype: filetype.filter(|f| f.enabled).cloned(),
        })
    }

    pub(crate) fn matches(&self, ctx: &FilterContext<'_>) -> bool {
        if let Some(f) = &self.filename
            && !f.matches(ctx.filename)
        {
            return false;
        }
        if let Some(h) = &self.hoster
            && !h.matches(ctx.host)
        {
            return false;
        }
        if let Some(u) = &self.url
            && !u.matches(ctx.url)
        {
            return false;
        }
        if let Some(sz) = &self.filesize {
            let Some(actual) = ctx.file_size else {
                return false;
            };
            if !sz.matches(actual) {
                return false;
            }
        }
        if let Some(ft) = &self.filetype
            && !ft.matches(ctx.file_type, ctx.filename)
        {
            return false;
        }
        true
    }

    pub(crate) fn filename_captures(&self, input: &str) -> Vec<String> {
        self.filename
            .as_ref()
            .and_then(|f| f.capture_groups(input))
            .unwrap_or_default()
    }

    pub(crate) fn hoster_captures(&self, input: &str) -> Vec<String> {
        self.hoster
            .as_ref()
            .and_then(|f| f.capture_groups(input))
            .unwrap_or_default()
    }

    pub(crate) fn url_captures(&self, input: &str) -> Vec<String> {
        self.url
            .as_ref()
            .and_then(|f| f.capture_groups(input))
            .unwrap_or_default()
    }
}

/// Serializable `LinkGrabber` filter rule.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FilterRule {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    /// When `true`, matching links are explicitly accepted (view/exception rule).
    pub accept_exception: bool,
    pub filename_filter: Option<RegexFilter>,
    pub hoster_filter: Option<RegexFilter>,
    pub url_filter: Option<RegexFilter>,
    pub filesize_filter: Option<FilesizeFilter>,
    pub filetype_filter: Option<FiletypeFilter>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FilterDecision {
    Accept,
    Drop { rule_name: String },
}

#[derive(Debug, Clone)]
struct CompiledFilterRule {
    name: String,
    accept_exception: bool,
    criteria: CompiledRuleCriteria,
}

/// Compiled `LinkGrabber` filter engine.
#[derive(Debug, Clone, Default)]
pub struct LinkFilterEngine {
    rules: Vec<CompiledFilterRule>,
}

impl LinkFilterEngine {
    pub fn compile(rules: &[FilterRule]) -> Result<Self, FilterError> {
        let mut compiled = Vec::new();
        for rule in rules {
            if !rule.enabled {
                continue;
            }
            let criteria = CompiledRuleCriteria::compile(
                rule.filename_filter.as_ref(),
                rule.hoster_filter.as_ref(),
                rule.url_filter.as_ref(),
                rule.filesize_filter.as_ref(),
                rule.filetype_filter.as_ref(),
            )?;
            compiled.push(CompiledFilterRule {
                name: rule.name.clone(),
                accept_exception: rule.accept_exception,
                criteria,
            });
        }
        Ok(Self { rules: compiled })
    }

    /// Evaluates rules: exception rules (`accept_exception = true`) take precedence over drop rules.
    #[must_use]
    pub fn evaluate(&self, ctx: &FilterContext<'_>) -> FilterDecision {
        for rule in &self.rules {
            if rule.accept_exception && rule.criteria.matches(ctx) {
                return FilterDecision::Accept;
            }
        }
        for rule in &self.rules {
            if !rule.accept_exception && rule.criteria.matches(ctx) {
                return FilterDecision::Drop {
                    rule_name: rule.name.clone(),
                };
            }
        }
        FilterDecision::Accept
    }
}
