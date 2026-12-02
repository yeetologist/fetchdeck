//! Theme presets, custom theme loading, and local UI appearance persistence.

use std::path::{Path, PathBuf};

use gpui_kit::component::theme::{Theme, ThemeMode, ThemeRegistry};
use gpui_kit::{App, SharedString, Window};
use serde::{Deserialize, Serialize};

pub const DEFAULT_LIGHT_THEME: &str = "Default Light";
pub const DEFAULT_DARK_THEME: &str = "Default Dark";

/// Built-in dark presets beyond `gpui-component`'s `Default Dark`.
const EXTRA_BUILTIN_DARK_NAMES: [&str; 3] = ["Nord", "Dracula", "OLED Black"];
const BUILTIN_THEMES_JSON: &str = include_str!("themes.json");

pub const THEME_PREFERENCES: [ThemePreference; 3] = [
    ThemePreference::System,
    ThemePreference::Light,
    ThemePreference::Dark,
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ThemePreference {
    #[default]
    System,
    Light,
    Dark,
}

impl ThemePreference {
    #[must_use]
    pub const fn label(self) -> &'static str {
        match self {
            Self::System => "System",
            Self::Light => "Light",
            Self::Dark => "Dark",
        }
    }
}

/// Per-machine UI preferences stored in `<data_dir>/ui.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct UiPrefs {
    pub theme_mode: ThemePreference,
    pub dark_theme: String,
    pub light_theme: String,
    pub show_overview: bool,
}

impl Default for UiPrefs {
    fn default() -> Self {
        Self {
            theme_mode: ThemePreference::System,
            dark_theme: DEFAULT_DARK_THEME.to_owned(),
            light_theme: DEFAULT_LIGHT_THEME.to_owned(),
            show_overview: true,
        }
    }
}

impl UiPrefs {
    #[must_use]
    pub fn file_path(data_dir: &Path) -> PathBuf {
        data_dir.join("ui.json")
    }

    #[must_use]
    pub fn themes_dir(data_dir: &Path) -> PathBuf {
        data_dir.join("themes")
    }

    /// Loads preferences from disk, falling back to defaults when missing or invalid.
    #[must_use]
    pub fn load(path: &Path) -> Self {
        let Ok(raw) = std::fs::read_to_string(path) else {
            return Self::default();
        };
        match serde_json::from_str(&raw) {
            Ok(prefs) => prefs,
            Err(err) => {
                tracing::warn!(path = %path.display(), %err, "ignoring invalid ui.json");
                Self::default()
            }
        }
    }

    /// Persists preferences to `<data_dir>/ui.json`.
    pub fn save(&self, path: &Path) -> std::io::Result<()> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let body = serde_json::to_string_pretty(self).map_err(std::io::Error::other)?;
        std::fs::write(path, body)
    }
}

/// Ensures built-in dark presets are registered in `ThemeRegistry` without overwriting
/// user-supplied themes of the same name.
pub fn register_builtin_themes(cx: &mut App) {
    let missing = EXTRA_BUILTIN_DARK_NAMES
        .iter()
        .any(|name| !ThemeRegistry::global(cx).themes().contains_key(*name));
    if !missing {
        return;
    }
    if let Err(err) = ThemeRegistry::global_mut(cx).load_themes_from_str(BUILTIN_THEMES_JSON) {
        tracing::error!(%err, "failed to load built-in dark themes");
    }
}

/// Returns available theme names for the requested mode in display order:
/// default first, then built-in presets, then custom themes alphabetically.
#[must_use]
pub fn available_themes(cx: &App, dark: bool) -> Vec<SharedString> {
    let registry = ThemeRegistry::global(cx);
    let mut names: Vec<SharedString> = registry
        .themes()
        .values()
        .filter(|t| t.mode.is_dark() == dark)
        .map(|t| t.name.clone())
        .collect();
    sort_theme_names(&mut names, dark);
    names
}

fn sort_theme_names(names: &mut [SharedString], dark: bool) {
    names.sort_by(|a, b| {
        theme_rank(a, dark)
            .cmp(&theme_rank(b, dark))
            .then_with(|| a.to_lowercase().cmp(&b.to_lowercase()))
    });
}

fn theme_rank(name: &str, dark: bool) -> usize {
    if dark {
        if name == DEFAULT_DARK_THEME {
            return 0;
        }
        if let Some(pos) = EXTRA_BUILTIN_DARK_NAMES.iter().position(|n| *n == name) {
            return pos + 1;
        }
        EXTRA_BUILTIN_DARK_NAMES.len() + 1
    } else {
        usize::from(name != DEFAULT_LIGHT_THEME)
    }
}

/// Resolves `preferred` to an existing theme of the matching mode, or falls back to the default.
#[must_use]
pub fn resolve_theme_name(cx: &App, preferred: &str, dark: bool) -> SharedString {
    let registry = ThemeRegistry::global(cx);
    if let Some(cfg) = registry.themes().get(preferred)
        && cfg.mode.is_dark() == dark
    {
        return cfg.name.clone();
    }
    if dark {
        registry.default_dark_theme().name.clone()
    } else {
        registry.default_light_theme().name.clone()
    }
}

/// Applies `prefs` to the global `Theme` and refreshes all windows.
pub fn apply_theme(prefs: &UiPrefs, window: Option<&mut Window>, cx: &mut App) {
    register_builtin_themes(cx);
    let light_name = resolve_theme_name(cx, &prefs.light_theme, false);
    let dark_name = resolve_theme_name(cx, &prefs.dark_theme, true);
    let (light_cfg, dark_cfg) = {
        let registry = ThemeRegistry::global(cx);
        let light = registry
            .themes()
            .get(&light_name)
            .cloned()
            .unwrap_or_else(|| registry.default_light_theme().clone());
        let dark = registry
            .themes()
            .get(&dark_name)
            .cloned()
            .unwrap_or_else(|| registry.default_dark_theme().clone());
        (light, dark)
    };
    {
        let theme = Theme::global_mut(cx);
        theme.light_theme = light_cfg;
        theme.dark_theme = dark_cfg;
    }
    let mode: ThemeMode = match prefs.theme_mode {
        ThemePreference::Light => ThemeMode::Light,
        ThemePreference::Dark => ThemeMode::Dark,
        ThemePreference::System => window
            .as_ref()
            .map_or_else(|| cx.window_appearance(), |w| w.appearance())
            .into(),
    };
    Theme::change(mode, window, cx);
}

#[cfg(test)]
mod tests {
    use gpui_kit::component::theme::ThemeSet;

    use super::*;

    #[test]
    fn builtin_themes_json_parses_all_dark_presets() {
        let parsed: ThemeSet = serde_json::from_str(BUILTIN_THEMES_JSON)
            .unwrap_or_else(|err| panic!("built-in themes.json must parse: {err}"));
        let names: Vec<&str> = parsed.themes.iter().map(|t| t.name.as_ref()).collect();
        assert_eq!(names, EXTRA_BUILTIN_DARK_NAMES);
        assert!(parsed.themes.iter().all(|t| t.mode.is_dark()));
    }

    #[test]
    fn prefs_roundtrip_and_missing_file_uses_defaults() {
        let dir = std::env::temp_dir().join(format!("fetchdeck-ui-prefs-{}", std::process::id()));
        let path = UiPrefs::file_path(&dir);
        let _ = std::fs::remove_dir_all(&dir);

        assert_eq!(UiPrefs::load(&path), UiPrefs::default());

        let saved = UiPrefs {
            theme_mode: ThemePreference::Dark,
            dark_theme: "Nord".to_owned(),
            light_theme: "Custom Light".to_owned(),
            show_overview: false,
        };
        saved.save(&path).expect("save ui.json");
        assert_eq!(UiPrefs::load(&path), saved);

        std::fs::write(&path, "{not json").expect("write corrupt json");
        assert_eq!(UiPrefs::load(&path), UiPrefs::default());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn theme_sorting_puts_default_then_builtins_then_custom_alpha() {
        let mut names: Vec<SharedString> = vec![
            "Zeta".into(),
            "OLED Black".into(),
            "Alpha".into(),
            "Default Dark".into(),
            "Dracula".into(),
            "Nord".into(),
        ];
        sort_theme_names(&mut names, true);
        let ordered: Vec<&str> = names.iter().map(AsRef::as_ref).collect();
        assert_eq!(
            ordered,
            vec![
                "Default Dark",
                "Nord",
                "Dracula",
                "OLED Black",
                "Alpha",
                "Zeta"
            ]
        );
    }
}
