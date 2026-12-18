//! The Scanner's settings, kept as JSON in the app's config directory.
//!
//! The Device Token is deliberately not here: it lives in the Windows Credential Manager
//! (see `secrets.rs`) so it never touches a plain file. Everything else is, and the file is
//! written with a temporary file and a rename so a crash cannot leave half a settings file.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Deserializer, Serialize, Serializer};

use crate::hotkey::{self, HotkeyError};

pub const DEFAULT_SELECT_HOTKEY: &str = "Ctrl+Alt+S";
pub const DEFAULT_REPEAT_HOTKEY: &str = "Ctrl+Alt+D";

/// The Interface Language: the language of the Scanner's own words. English, Japanese, or
/// Japanese with furigana, chosen here and not shared with the web app (ADR 0015).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum InterfaceLanguage {
    #[default]
    En,
    Ja,
    JaFurigana,
}

impl InterfaceLanguage {
    pub fn as_str(self) -> &'static str {
        match self {
            InterfaceLanguage::En => "en",
            InterfaceLanguage::Ja => "ja",
            InterfaceLanguage::JaFurigana => "ja-furigana",
        }
    }

    /// Anything that is not one of the three is the default, like `@vjt/core` does.
    pub fn parse(text: &str) -> InterfaceLanguage {
        match text {
            "ja" => InterfaceLanguage::Ja,
            "ja-furigana" => InterfaceLanguage::JaFurigana,
            _ => InterfaceLanguage::En,
        }
    }
}

impl Serialize for InterfaceLanguage {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for InterfaceLanguage {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let text = String::deserialize(deserializer)?;
        Ok(InterfaceLanguage::parse(&text))
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Hotkeys {
    /// Opens the box-drawing overlay.
    pub select_box: String,
    /// Captures the last box again, with no overlay.
    pub repeat_box: String,
}

impl Default for Hotkeys {
    fn default() -> Self {
        Self {
            select_box: DEFAULT_SELECT_HOTKEY.to_string(),
            repeat_box: DEFAULT_REPEAT_HOTKEY.to_string(),
        }
    }
}

/// Everything the Learner can set, except the Device Token.
///
/// `default` keeps an older file loading after the struct grows.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// The server's address, `http(s)://host[:port]`. Empty until the Learner sets it.
    pub server_url: String,
    pub interface_language: InterfaceLanguage,
    pub hotkeys: Hotkeys,
    /// The output device whose sound is recorded, by the id Windows gives it. Empty is the
    /// default output device, followed when it changes.
    pub audio_device: String,
}

impl Settings {
    /// The Scanner can talk to a server once it has an address (the token is checked apart).
    pub fn has_server(&self) -> bool {
        !self.server_url.is_empty()
    }
}

/// Why a server address was refused.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum UrlError {
    /// Not a URL at all, or it does not start with http:// or https://.
    NotHttp,
    /// "http://" and nothing after it.
    NoHost,
    /// "http://user:pass@host": credentials belong in the Device Token.
    HasCredentials,
    /// A "?query" or "#fragment": an address, not a page.
    HasQueryOrFragment,
}

/// Checks a server address and writes it canonically: lowercase host, no trailing slash.
/// `http://Server:8080/` and `http://server:8080` are the same server.
pub fn normalize_server_url(input: &str) -> Result<String, UrlError> {
    let trimmed = input.trim();
    let lower = trimmed.to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://")) {
        return Err(UrlError::NotHttp);
    }
    let url = reqwest::Url::parse(trimmed).map_err(|_| UrlError::NoHost)?;
    if url.host_str().is_none_or(str::is_empty) {
        return Err(UrlError::NoHost);
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(UrlError::HasCredentials);
    }
    if url.query().is_some() || url.fragment().is_some() {
        return Err(UrlError::HasQueryOrFragment);
    }
    Ok(url.as_str().trim_end_matches('/').to_string())
}

/// One thing wrong with the settings, for the settings window to put next to the field.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "field", content = "reason", rename_all = "camelCase")]
pub enum SettingsIssue {
    ServerUrl(UrlIssue),
    SelectHotkey(HotkeyIssue),
    RepeatHotkey(HotkeyIssue),
    /// Both hotkeys are the same keys.
    SameHotkeys,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum UrlIssue {
    NotHttp,
    NoHost,
    HasCredentials,
    HasQueryOrFragment,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum HotkeyIssue {
    Empty,
    NeedsModifier,
    NoKey,
    TwoKeys,
    UnknownKey,
    RepeatedModifier,
}

impl From<UrlError> for UrlIssue {
    fn from(e: UrlError) -> Self {
        match e {
            UrlError::NotHttp => UrlIssue::NotHttp,
            UrlError::NoHost => UrlIssue::NoHost,
            UrlError::HasCredentials => UrlIssue::HasCredentials,
            UrlError::HasQueryOrFragment => UrlIssue::HasQueryOrFragment,
        }
    }
}

impl From<HotkeyError> for HotkeyIssue {
    fn from(e: HotkeyError) -> Self {
        match e {
            HotkeyError::Empty => HotkeyIssue::Empty,
            HotkeyError::NeedsModifier => HotkeyIssue::NeedsModifier,
            HotkeyError::NoKey => HotkeyIssue::NoKey,
            HotkeyError::TwoKeys => HotkeyIssue::TwoKeys,
            HotkeyError::UnknownKey(_) => HotkeyIssue::UnknownKey,
            HotkeyError::RepeatedModifier(_) => HotkeyIssue::RepeatedModifier,
        }
    }
}

/// Checks everything the Learner entered and returns the settings in canonical form, or every
/// problem found at once so the window can mark each field. An empty server address is
/// allowed: it means "not set up yet".
pub fn validate(settings: &Settings) -> Result<Settings, Vec<SettingsIssue>> {
    let mut issues = Vec::new();
    let mut out = settings.clone();

    if settings.server_url.trim().is_empty() {
        out.server_url = String::new();
    } else {
        match normalize_server_url(&settings.server_url) {
            Ok(url) => out.server_url = url,
            Err(e) => issues.push(SettingsIssue::ServerUrl(e.into())),
        }
    }

    let select = hotkey::normalize(&settings.hotkeys.select_box);
    let repeat = hotkey::normalize(&settings.hotkeys.repeat_box);
    match &select {
        Ok(h) => out.hotkeys.select_box = h.clone(),
        Err(e) => issues.push(SettingsIssue::SelectHotkey(e.clone().into())),
    }
    match &repeat {
        Ok(h) => out.hotkeys.repeat_box = h.clone(),
        Err(e) => issues.push(SettingsIssue::RepeatHotkey(e.clone().into())),
    }
    if let (Ok(a), Ok(b)) = (&select, &repeat)
        && a == b
    {
        issues.push(SettingsIssue::SameHotkeys);
    }

    if issues.is_empty() {
        Ok(out)
    } else {
        Err(issues)
    }
}

/// The settings file.
pub struct SettingsFile {
    path: PathBuf,
}

impl SettingsFile {
    pub fn new(config_dir: &Path) -> Self {
        Self {
            path: config_dir.join("settings.json"),
        }
    }

    /// Reads the settings. A missing file is the defaults. A file that cannot be read as
    /// settings is moved aside (so the Learner's data is not silently overwritten) and the
    /// defaults are used.
    pub fn load(&self) -> Settings {
        let text = match fs::read_to_string(&self.path) {
            Ok(text) => text,
            Err(_) => return Settings::default(),
        };
        match serde_json::from_str::<Settings>(&text) {
            Ok(settings) => settings,
            Err(_) => {
                let _ = fs::rename(&self.path, self.path.with_extension("json.bad"));
                Settings::default()
            }
        }
    }

    pub fn save(&self, settings: &Settings) -> io::Result<()> {
        if let Some(dir) = self.path.parent() {
            fs::create_dir_all(dir)?;
        }
        let json = serde_json::to_string_pretty(settings).map_err(io::Error::other)?;
        let tmp = self.path.with_extension("json.tmp");
        fs::write(&tmp, json)?;
        fs::rename(&tmp, &self.path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("vjt-scanner-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn defaults_are_unconfigured_english_with_the_standard_hotkeys() {
        let s = Settings::default();
        assert_eq!(s.server_url, "");
        assert!(!s.has_server());
        assert_eq!(s.interface_language, InterfaceLanguage::En);
        assert_eq!(s.hotkeys.select_box, "Ctrl+Alt+S");
        assert_eq!(s.hotkeys.repeat_box, "Ctrl+Alt+D");
        assert_eq!(s.audio_device, "", "the default output device");
    }

    #[test]
    fn settings_serialise_in_camel_case() {
        let s = Settings {
            server_url: "http://192.168.1.20:8080".into(),
            interface_language: InterfaceLanguage::JaFurigana,
            hotkeys: Hotkeys {
                select_box: "Ctrl+Alt+S".into(),
                repeat_box: "Alt+F2".into(),
            },
            audio_device: "{0.0.0.00000000}.{abc}".into(),
        };
        let json: serde_json::Value = serde_json::to_value(&s).unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "serverUrl": "http://192.168.1.20:8080",
                "interfaceLanguage": "ja-furigana",
                "hotkeys": { "selectBox": "Ctrl+Alt+S", "repeatBox": "Alt+F2" },
                "audioDevice": "{0.0.0.00000000}.{abc}"
            })
        );
        let back: Settings = serde_json::from_value(json).unwrap();
        assert_eq!(back, s);
    }

    #[test]
    fn a_partial_or_unknown_file_still_loads() {
        let s: Settings =
            serde_json::from_str(r#"{"serverUrl":"http://a","futureField":1}"#).unwrap();
        assert_eq!(s.server_url, "http://a");
        assert_eq!(s.hotkeys, Hotkeys::default());
        let s: Settings = serde_json::from_str(r#"{"interfaceLanguage":"klingon"}"#).unwrap();
        assert_eq!(s.interface_language, InterfaceLanguage::En);
    }

    #[test]
    fn server_urls_are_checked_and_written_canonically() {
        assert_eq!(
            normalize_server_url("http://192.168.1.20:8080").unwrap(),
            "http://192.168.1.20:8080"
        );
        assert_eq!(
            normalize_server_url("  HTTPS://Vjt.Example.com/  ").unwrap(),
            "https://vjt.example.com"
        );
        assert_eq!(
            normalize_server_url("http://host/sub/path/").unwrap(),
            "http://host/sub/path"
        );
        assert_eq!(
            normalize_server_url("http://localhost").unwrap(),
            "http://localhost"
        );
    }

    #[test]
    fn bad_server_urls_say_why() {
        assert_eq!(normalize_server_url("").unwrap_err(), UrlError::NotHttp);
        assert_eq!(
            normalize_server_url("192.168.1.20:8080").unwrap_err(),
            UrlError::NotHttp
        );
        assert_eq!(
            normalize_server_url("ftp://host").unwrap_err(),
            UrlError::NotHttp
        );
        assert_eq!(
            normalize_server_url("javascript:alert(1)").unwrap_err(),
            UrlError::NotHttp
        );
        assert_eq!(
            normalize_server_url("http://").unwrap_err(),
            UrlError::NoHost
        );
        assert_eq!(
            normalize_server_url("http://user:pw@host").unwrap_err(),
            UrlError::HasCredentials
        );
        assert_eq!(
            normalize_server_url("http://host/?a=1").unwrap_err(),
            UrlError::HasQueryOrFragment
        );
        assert_eq!(
            normalize_server_url("http://host/#x").unwrap_err(),
            UrlError::HasQueryOrFragment
        );
    }

    #[test]
    fn validate_canonicalises_and_collects_every_problem() {
        let ok = validate(&Settings {
            server_url: "HTTP://Host:80/".into(),
            hotkeys: Hotkeys {
                select_box: "ctrl+alt+s".into(),
                repeat_box: "alt+f3".into(),
            },
            ..Settings::default()
        })
        .unwrap();
        assert_eq!(ok.server_url, "http://host");
        assert_eq!(ok.hotkeys.select_box, "Ctrl+Alt+S");
        assert_eq!(ok.hotkeys.repeat_box, "Alt+F3");

        let issues = validate(&Settings {
            server_url: "nope".into(),
            hotkeys: Hotkeys {
                select_box: "S".into(),
                repeat_box: "Ctrl+Banana".into(),
            },
            ..Settings::default()
        })
        .unwrap_err();
        assert_eq!(
            issues,
            vec![
                SettingsIssue::ServerUrl(UrlIssue::NotHttp),
                SettingsIssue::SelectHotkey(HotkeyIssue::NeedsModifier),
                SettingsIssue::RepeatHotkey(HotkeyIssue::UnknownKey),
            ]
        );
    }

    #[test]
    fn an_empty_server_is_allowed_but_identical_hotkeys_are_not() {
        assert!(validate(&Settings::default()).is_ok());
        let same = validate(&Settings {
            hotkeys: Hotkeys {
                select_box: "Ctrl+Alt+S".into(),
                repeat_box: "alt+ctrl+s".into(),
            },
            ..Settings::default()
        })
        .unwrap_err();
        assert_eq!(same, vec![SettingsIssue::SameHotkeys]);
    }

    #[test]
    fn issues_serialise_with_their_field_and_reason() {
        let json =
            serde_json::to_value(SettingsIssue::SelectHotkey(HotkeyIssue::NeedsModifier)).unwrap();
        assert_eq!(
            json,
            serde_json::json!({ "field": "selectHotkey", "reason": "needsModifier" })
        );
        let json = serde_json::to_value(SettingsIssue::SameHotkeys).unwrap();
        assert_eq!(json, serde_json::json!({ "field": "sameHotkeys" }));
    }

    #[test]
    fn the_file_round_trips_and_a_missing_file_is_the_defaults() {
        let dir = temp_dir("roundtrip");
        let file = SettingsFile::new(&dir);
        assert_eq!(file.load(), Settings::default());
        let s = Settings {
            server_url: "https://vjt.example.com".into(),
            interface_language: InterfaceLanguage::Ja,
            hotkeys: Hotkeys::default(),
            audio_device: String::new(),
        };
        file.save(&s).unwrap();
        assert_eq!(file.load(), s);
        assert!(!dir.join("settings.json.tmp").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_corrupt_file_is_moved_aside_not_overwritten() {
        let dir = temp_dir("corrupt");
        fs::write(dir.join("settings.json"), "{ not json").unwrap();
        let file = SettingsFile::new(&dir);
        assert_eq!(file.load(), Settings::default());
        assert!(dir.join("settings.json.bad").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_token_is_never_part_of_the_settings_file() {
        let json = serde_json::to_string(&Settings::default())
            .unwrap()
            .to_lowercase();
        assert!(!json.contains("token"));
    }
}
