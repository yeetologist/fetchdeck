//! Per-domain chunk and parallel-download limits (ADR-032), edited as one line per rule.

use std::collections::HashSet;
use std::fmt::Write as _;

use serde::{Deserialize, Serialize};

use crate::linkgrabber::domain_covers;

/// Limits that apply to every URL whose host the rule's `domain` covers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HosterRule {
    pub domain: String,
    pub max_chunks: Option<usize>,
    pub max_parallel: Option<usize>,
}

/// Parses `<domain> [chunks=N] [parallel=N]` lines; blank lines and `#` comments are skipped.
pub fn parse_hoster_rules(text: &str) -> Result<Vec<HosterRule>, String> {
    let mut rules: Vec<HosterRule> = Vec::new();
    let mut seen = HashSet::new();
    for (index, raw) in text.lines().enumerate() {
        let line = raw.trim();
        let number = index + 1;
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let mut tokens = line.split_whitespace();
        let raw_domain = tokens.next().unwrap_or_default();
        let domain = raw_domain.to_ascii_lowercase();
        if domain.is_empty() || domain.contains(['/', ':']) {
            return Err(format!("line {number}: invalid domain '{raw_domain}'"));
        }
        let mut rule = HosterRule {
            domain: domain.clone(),
            max_chunks: None,
            max_parallel: None,
        };
        for token in tokens {
            let (key, value) = token
                .split_once('=')
                .ok_or_else(|| format!("line {number}: expected key=value, got '{token}'"))?;
            let parsed = || match value.parse::<usize>() {
                Ok(n) if n >= 1 => Ok(n),
                _ => Err(format!("line {number}: {key} must be a number ≥ 1")),
            };
            match key {
                "chunks" => rule.max_chunks = Some(parsed()?),
                "parallel" => rule.max_parallel = Some(parsed()?),
                other => return Err(format!("line {number}: unknown key '{other}'")),
            }
        }
        if rule.max_chunks.is_none() && rule.max_parallel.is_none() {
            return Err(format!("line {number}: rule needs chunks=N or parallel=N"));
        }
        if !seen.insert(domain) {
            return Err(format!("line {number}: duplicate domain '{}'", rule.domain));
        }
        rules.push(rule);
    }
    Ok(rules)
}

/// Inverse of [`parse_hoster_rules`], for showing the saved rules in the Settings form.
#[must_use]
pub fn format_hoster_rules(rules: &[HosterRule]) -> String {
    let mut lines = Vec::with_capacity(rules.len());
    for rule in rules {
        let mut line = rule.domain.clone();
        if let Some(chunks) = rule.max_chunks {
            let _ = write!(line, " chunks={chunks}");
        }
        if let Some(parallel) = rule.max_parallel {
            let _ = write!(line, " parallel={parallel}");
        }
        lines.push(line);
    }
    lines.join("\n")
}

/// The rule covering `host`, preferring the most specific (longest) domain.
#[must_use]
pub(crate) fn rule_for<'a>(rules: &'a [HosterRule], host: &str) -> Option<&'a HosterRule> {
    rules
        .iter()
        .filter(|rule| domain_covers(&rule.domain, host))
        .max_by_key(|rule| rule.domain.len())
}

/// True when the rule covering `host` already has `max_parallel` matching active downloads.
#[must_use]
pub(crate) fn parallel_limit_reached(
    rules: &[HosterRule],
    host: &str,
    active_hosts: &[&str],
) -> bool {
    let Some(rule) = rule_for(rules, host) else {
        return false;
    };
    let Some(limit) = rule.max_parallel else {
        return false;
    };
    let used = active_hosts
        .iter()
        .filter(|active| rule_for(rules, active).is_some_and(|r| r.domain == rule.domain))
        .count();
    used >= limit
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rule(domain: &str, chunks: Option<usize>, parallel: Option<usize>) -> HosterRule {
        HosterRule {
            domain: domain.to_owned(),
            max_chunks: chunks,
            max_parallel: parallel,
        }
    }

    #[test]
    fn parses_rules_skipping_comments_and_blank_lines() {
        let text =
            "# limits\n\nExample.COM chunks=1 parallel=2\nsub.example.com chunks=3\n# done\n";
        assert_eq!(
            parse_hoster_rules(text).expect("valid"),
            [
                rule("example.com", Some(1), Some(2)),
                rule("sub.example.com", Some(3), None),
            ]
        );
    }

    #[test]
    fn reports_errors_with_their_line_number() {
        assert_eq!(
            parse_hoster_rules(" \n# only comments\n").expect("empty"),
            []
        );
        for (text, expected) in [
            ("a.com chunks=1\nb.com foo=1", "line 2: unknown key 'foo'"),
            (
                "a.com chunks=1\nb.com chunks=0",
                "line 2: chunks must be a number ≥ 1",
            ),
            ("a.com parallel=x", "line 1: parallel must be a number ≥ 1"),
            (
                "a.com\nb.com chunks=1",
                "line 1: rule needs chunks=N or parallel=N",
            ),
            (
                "http://a.com chunks=2",
                "line 1: invalid domain 'http://a.com'",
            ),
            ("a.com:8080 chunks=2", "line 1: invalid domain 'a.com:8080'"),
            (
                "a.com chunks=2\nA.com parallel=1",
                "line 2: duplicate domain 'a.com'",
            ),
        ] {
            assert_eq!(parse_hoster_rules(text), Err(expected.to_owned()), "{text}");
        }
    }

    #[test]
    fn format_round_trips_through_parse() {
        let rules = [
            rule("example.com", Some(1), Some(2)),
            rule("other.net", None, Some(4)),
        ];
        assert_eq!(
            format_hoster_rules(&rules),
            "example.com chunks=1 parallel=2\nother.net parallel=4"
        );
        assert_eq!(
            parse_hoster_rules(&format_hoster_rules(&rules)),
            Ok(rules.to_vec())
        );
        assert_eq!(format_hoster_rules(&[]), "");
    }

    #[test]
    fn rule_for_uses_subdomains_and_prefers_the_longest_domain() {
        let rules = [
            rule("example.com", Some(4), None),
            rule("files.example.com", Some(1), Some(1)),
            rule("other.net", None, Some(2)),
        ];
        assert_eq!(
            rule_for(&rules, "www.example.com").map(|r| r.domain.as_str()),
            Some("example.com")
        );
        assert_eq!(
            rule_for(&rules, "files.example.com").map(|r| r.domain.as_str()),
            Some("files.example.com")
        );
        assert_eq!(
            rule_for(&rules, "cdn.files.example.com").map(|r| r.domain.as_str()),
            Some("files.example.com")
        );
        assert!(rule_for(&rules, "example.com.evil.net").is_none());
        assert!(rule_for(&rules, "notexample.com").is_none());
    }

    #[test]
    fn parallel_limit_counts_matching_active_hosts() {
        let rules = [
            rule("example.com", None, Some(1)),
            rule("files.example.com", None, Some(2)),
        ];
        assert!(!parallel_limit_reached(&rules, "example.com", &[]));
        assert!(parallel_limit_reached(
            &rules,
            "example.com",
            &["www.example.com"]
        ));
        // Two active downloads on the specific rule are fine, one is below its limit of 2.
        assert!(!parallel_limit_reached(
            &rules,
            "files.example.com",
            &["files.example.com"]
        ));
        assert!(parallel_limit_reached(
            &rules,
            "files.example.com",
            &["a.files.example.com", "files.example.com"]
        ));
        // Unrelated hosts do not count, and hosts without a rule are never blocked.
        assert!(!parallel_limit_reached(
            &rules,
            "other.net",
            &["a.com", "b.com"]
        ));
        assert!(!parallel_limit_reached(
            &[rule("example.com", Some(2), None)],
            "example.com",
            &["example.com", "example.com"]
        ));
    }
}
