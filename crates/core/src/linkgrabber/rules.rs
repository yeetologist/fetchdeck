use std::collections::HashMap;
use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Serialize};

use crate::linkgrabber::filter::{
    CompiledRuleCriteria, FilesizeFilter, FiletypeFilter, FilterContext, FilterError, RegexFilter,
};
use crate::linkgrabber::naming::{FilenameNormalizer, ParsedFilename};
use crate::linkgrabber::{GrabbedLink, GrabbedPackage};

/// Template placeholder expanded to a sanitized package name in download folder paths.
pub const PACKAGE_NAME_VAR: &str = "<fd:packagename>";

static VAR_RE: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r"(?i)<(?:fd|jd):([a-z0-9_.-]+)(?::([a-z0-9_.-]+))?\s*/?\s*>")
        .unwrap_or_else(|_| unreachable!())
});

static PACKAGE_NAME_VAR_RE: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: static regex literal verified at compile/test time.
    Regex::new(r"(?i)<(?:fd:)?packagename\s*/?\s*>").unwrap_or_else(|_| unreachable!())
});

/// Returns `true` when `template` contains `<fd:packagename>` or `<packagename>`.
#[must_use]
pub fn contains_package_name_var(template: &str) -> bool {
    PACKAGE_NAME_VAR_RE.is_match(template)
}

/// Expands `<fd:packagename>` (and `<packagename>`) in `template` using a filesystem-safe
/// package name. Paths without a placeholder are returned unchanged.
#[must_use]
pub fn resolve_download_folder(template: &str, package_name: &str) -> String {
    if !contains_package_name_var(template) {
        return template.to_owned();
    }
    let cleaned = FilenameNormalizer::clean_filename(package_name);
    let safe = match cleaned.trim() {
        "" | "." | ".." => "package",
        other => other,
    };
    PACKAGE_NAME_VAR_RE.replace_all(template, safe).into_owned()
}

/// Serializable Packagizer rule.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PackageRule {
    pub name: String,
    pub enabled: bool,
    pub filename_filter: Option<RegexFilter>,
    pub hoster_filter: Option<RegexFilter>,
    pub url_filter: Option<RegexFilter>,
    pub filesize_filter: Option<FilesizeFilter>,
    pub filetype_filter: Option<FiletypeFilter>,
    pub package_name: Option<String>,
    pub download_folder: Option<String>,
    pub filename: Option<String>,
    pub auto_extract: Option<bool>,
    pub priority: Option<i8>,
    pub link_enabled: Option<bool>,
}

/// Evaluation context for `<jd:*>` template variable expansion.
#[derive(Debug, Clone)]
pub struct RuleEvalContext<'a> {
    pub org_filename: &'a str,
    pub org_filename_without_ext: &'a str,
    pub org_filetype: &'a str,
    pub package_name: &'a str,
    pub org_package_name: &'a str,
    pub hoster: &'a str,
    pub default_download_path: &'a str,
    pub filename_captures: Vec<String>,
    pub hoster_captures: Vec<String>,
    pub source_captures: Vec<String>,
}

/// Expands `<fd:*>` Packagizer variables.
#[must_use]
pub fn expand_variables(template: &str, ctx: &RuleEvalContext<'_>) -> String {
    VAR_RE
        .replace_all(template, |caps: &regex::Captures<'_>| {
            let var_name = caps.get(1).map_or("", |m| m.as_str()).to_ascii_lowercase();
            let modifier = caps.get(2).map(|m| m.as_str());

            match (var_name.as_str(), modifier) {
                ("orgfilename", None) => ctx.org_filename.to_owned(),
                ("orgfilename", Some(idx_str)) => capture_at(&ctx.filename_captures, idx_str),
                ("orgfilenamewithoutext", None) => ctx.org_filename_without_ext.to_owned(),
                ("orgfiletype", None) => ctx.org_filetype.to_owned(),
                ("packagename", None) => ctx.package_name.to_owned(),
                ("orgpackagename", None) => ctx.org_package_name.to_owned(),
                ("hoster", None) => ctx.hoster.to_owned(),
                ("hoster", Some(idx_str)) => capture_at(&ctx.hoster_captures, idx_str),
                ("source", Some(idx_str)) => capture_at(&ctx.source_captures, idx_str),
                ("default_download_path", None) => ctx.default_download_path.to_owned(),
                _ => caps
                    .get(0)
                    .map_or_else(String::new, |m| m.as_str().to_owned()),
            }
        })
        .into_owned()
}

fn capture_at(captures: &[String], idx_str: &str) -> String {
    idx_str
        .parse::<usize>()
        .ok()
        .and_then(|idx| captures.get(idx))
        .cloned()
        .unwrap_or_default()
}

#[derive(Debug, Clone)]
struct CompiledPackageRule {
    criteria: CompiledRuleCriteria,
    package_name: Option<String>,
    download_folder: Option<String>,
    filename: Option<String>,
    auto_extract: Option<bool>,
    priority: Option<i8>,
    link_enabled: Option<bool>,
}

/// Compiled Packagizer rule engine.
#[derive(Debug, Clone, Default)]
pub struct PackageRuleEngine {
    rules: Vec<CompiledPackageRule>,
}

impl PackageRuleEngine {
    pub fn compile(rules: &[PackageRule]) -> Result<Self, FilterError> {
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
            compiled.push(CompiledPackageRule {
                criteria,
                package_name: rule.package_name.clone(),
                download_folder: rule.download_folder.clone(),
                filename: rule.filename.clone(),
                auto_extract: rule.auto_extract,
                priority: rule.priority,
                link_enabled: rule.link_enabled,
            });
        }
        Ok(Self { rules: compiled })
    }

    /// Applies all matching enabled rules in order to `link`.
    pub fn apply(&self, link: &mut GrabbedLink, default_download_dir: &str) {
        let org_filename = link.filename.clone();
        let parsed = ParsedFilename::parse(&org_filename);
        let org_filetype = parsed
            .extension()
            .map_or("", |e| e.trim_start_matches('.'))
            .to_owned();
        let org_package_name = link.desired_package.clone().unwrap_or_default();

        for rule in &self.rules {
            let ctx = FilterContext {
                url: &link.url,
                host: &link.host,
                filename: &link.filename,
                file_size: link.file_size,
                file_type: link.file_type,
            };

            if !rule.criteria.matches(&ctx) {
                continue;
            }

            let filename_captures = rule.criteria.filename_captures(&link.filename);
            let hoster_captures = rule.criteria.hoster_captures(&link.host);
            let source_captures = rule.criteria.url_captures(&link.url);

            let current_pkg = link.desired_package.clone().unwrap_or_default();
            let eval_ctx = RuleEvalContext {
                org_filename: &org_filename,
                org_filename_without_ext: parsed.stem(),
                org_filetype: &org_filetype,
                package_name: &current_pkg,
                org_package_name: &org_package_name,
                hoster: &link.host,
                default_download_path: default_download_dir,
                filename_captures,
                hoster_captures,
                source_captures,
            };

            if let Some(tpl) = &rule.package_name {
                let expanded = expand_variables(tpl, &eval_ctx);
                let cleaned = FilenameNormalizer::clean_package_name(&expanded, false);
                if !cleaned.is_empty() {
                    link.desired_package = Some(cleaned);
                }
            }

            // Refresh `package_name` for subsequent download_folder / filename templates.
            let updated_pkg = link.desired_package.clone().unwrap_or_default();
            let eval_ctx = RuleEvalContext {
                package_name: &updated_pkg,
                ..eval_ctx
            };

            if let Some(tpl) = &rule.download_folder {
                let expanded = expand_variables(tpl, &eval_ctx);
                if !expanded.trim().is_empty() {
                    link.download_folder = Some(expanded);
                }
            }
            if let Some(tpl) = &rule.filename {
                let expanded = expand_variables(tpl, &eval_ctx);
                let cleaned = FilenameNormalizer::clean_filename(&expanded);
                if !cleaned.is_empty() {
                    link.filename = cleaned;
                }
            }
            if let Some(ae) = rule.auto_extract {
                link.auto_extract = Some(ae);
            }
            if let Some(prio) = rule.priority {
                link.priority = prio;
            }
            if let Some(en) = rule.link_enabled {
                link.enabled = en;
            }
        }
    }
}

/// Derives package names, applies `PackageRuleEngine`, and deterministically groups links
/// sharing `(package_name, download_folder)` in first-seen package order.
#[must_use]
pub fn group_into_packages(
    links: Vec<GrabbedLink>,
    default_download_dir: &str,
    engine: &PackageRuleEngine,
) -> Vec<GrabbedPackage> {
    let mut index_by_key: HashMap<(String, String), usize> = HashMap::new();
    let mut packages: Vec<GrabbedPackage> = Vec::new();

    for mut link in links {
        if link.desired_package.is_none() {
            let derived = FilenameNormalizer::derive_package_name(&link.filename)
                .map(|raw| FilenameNormalizer::clean_package_name(&raw, true))
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "Various".to_owned());
            link.desired_package = Some(derived);
        }

        engine.apply(&mut link, default_download_dir);

        let pkg_name = link
            .desired_package
            .clone()
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "Various".to_owned());
        let folder = link
            .download_folder
            .clone()
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| default_download_dir.to_owned());

        let key = (pkg_name.clone(), folder.clone());
        if let Some(&idx) = index_by_key.get(&key) {
            packages[idx].links.push(link);
        } else {
            let idx = packages.len();
            index_by_key.insert(key, idx);
            packages.push(GrabbedPackage {
                name: pkg_name,
                download_folder: folder,
                links: vec![link],
            });
        }
    }

    packages
}
