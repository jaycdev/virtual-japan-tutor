//! The Scanner's settings, kept as JSON in the app's config directory.
//!
//! The Device Token is deliberately not here: it lives in the Windows Credential Manager
//! (see `secrets.rs`) so it never touches a plain file. Everything else is, and the file is
//! written with a temporary file and a rename so a crash cannot leave half a settings file.

use std::collections::BTreeMap;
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
    /// The Source the Learner chose for a program, by its lowercase process name, used as the
    /// Source's default the next time a capture comes from that program (GLOSSARY: Source).
    /// Written only by `remember_source` and `forget_source`, never by the settings window.
    pub remembered_sources: BTreeMap<String, String>,
    /// What the picker's "Add to a MaruMori Study List" option was left at: ticked or not, and
    /// the list's key, so the next capture starts the same way (ADR 0018). Written only by
    /// `remember_study_list`, never by the settings window.
    pub marumori_study_list: StudyListChoice,
}

/// What the Learner last chose in the picker's "Add to a MaruMori Study List" option.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct StudyListChoice {
    /// The box was ticked.
    pub enabled: bool,
    /// MaruMori's key of the list that was chosen; empty when none was.
    pub list_key: String,
}

/// The longest list key the server takes (`MaruMoriStudyListAddRequest.listKey`), in characters.
pub const MAX_LIST_KEY_CHARS: usize = 100;

/// Why a Study List choice could not be remembered.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum StudyListMemoryError {
    /// The list's key is longer than the server takes.
    ListKeyTooLong,
}

impl std::fmt::Display for StudyListMemoryError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            StudyListMemoryError::ListKeyTooLong => {
                write!(f, "the list key is over {MAX_LIST_KEY_CHARS} characters")
            }
        }
    }
}

/// The longest Source the server keeps, in characters.
pub const MAX_SOURCE_CHARS: usize = 100;
/// A program's file name is far shorter; this only stops a runaway key.
const MAX_PROGRAM_CHARS: usize = 128;

/// Why a Source could not be remembered.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SourceMemoryError {
    /// The program has no name to remember it by.
    NoProgram,
    /// The program's name is longer than any file name.
    ProgramTooLong,
    /// The Source is longer than the server keeps.
    SourceTooLong,
}

impl std::fmt::Display for SourceMemoryError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            SourceMemoryError::NoProgram => write!(f, "there is no program to remember it for"),
            SourceMemoryError::ProgramTooLong => write!(f, "the program name is too long"),
            SourceMemoryError::SourceTooLong => {
                write!(f, "the Source is over {MAX_SOURCE_CHARS} characters")
            }
        }
    }
}

/// What a program is remembered by: its name without spaces at the ends, in lowercase.
/// Windows file names ignore case, so `Game` and `game` are one program.
pub fn program_key(program: &str) -> Result<String, SourceMemoryError> {
    let key = program.trim().to_lowercase();
    if key.is_empty() {
        return Err(SourceMemoryError::NoProgram);
    }
    if key.chars().count() > MAX_PROGRAM_CHARS {
        return Err(SourceMemoryError::ProgramTooLong);
    }
    Ok(key)
}

impl Settings {
    /// These settings with what the picker remembers, taken from `current`: the Sources and the
    /// Study List choice. The settings window saves what it was opened with, which may be older
    /// than something the picker has remembered since.
    pub fn keeping_picker_memory_of(mut self, current: &Settings) -> Settings {
        self.remembered_sources = current.remembered_sources.clone();
        self.marumori_study_list = current.marumori_study_list.clone();
        self
    }

    /// Remembers whether the Study List option was ticked and which list was chosen (trimmed;
    /// empty means "none").
    pub fn remember_study_list(
        &mut self,
        enabled: bool,
        list_key: &str,
    ) -> Result<(), StudyListMemoryError> {
        let list_key = list_key.trim();
        if list_key.chars().count() > MAX_LIST_KEY_CHARS {
            return Err(StudyListMemoryError::ListKeyTooLong);
        }
        self.marumori_study_list = StudyListChoice {
            enabled,
            list_key: list_key.to_string(),
        };
        Ok(())
    }

    /// Remembers `source` (trimmed; empty means "no Source") as the default for `program`.
    pub fn remember_source(
        &mut self,
        program: &str,
        source: &str,
    ) -> Result<(), SourceMemoryError> {
        let key = program_key(program)?;
        let source = source.trim();
        if source.chars().count() > MAX_SOURCE_CHARS {
            return Err(SourceMemoryError::SourceTooLong);
        }
        self.remembered_sources.insert(key, source.to_string());
        Ok(())
    }

    /// Forgets what was remembered for `program`, so its default is the window's title again.
    /// Returns whether there was anything to forget.
    pub fn forget_source(&mut self, program: &str) -> Result<bool, SourceMemoryError> {
        let key = program_key(program)?;
        Ok(self.remembered_sources.remove(&key).is_some())
    }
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
    /// The server address changed while the saved Device Token was kept: the token was not
    /// saved for that address, so it has to be entered again.
    TokenNeeded,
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

/// Whether two server addresses are the same address once both are written canonically.
pub fn same_address(a: &str, b: &str) -> bool {
    match (normalize_server_url(a), normalize_server_url(b)) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

/// Whether saving would send the kept Device Token to an address it was not saved for: a token
/// is kept, there is one, and the address moves from one server to another. Setting the first
/// address (none before) and clearing it are not moves.
pub fn token_needed_again(old_url: &str, new_url: &str, token_kept: bool, has_token: bool) -> bool {
    token_kept
        && has_token
        && !old_url.trim().is_empty()
        && !new_url.trim().is_empty()
        && !same_address(old_url, new_url)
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

    /// Reads the settings. A missing file is the defaults (a first run). A file that is there
    /// but cannot be read at all (locked, no permission) is an error, not the defaults: the
    /// caller must not go on as if it were a first run and then save over the real file. A
    /// file that was read but is not settings is moved aside, so the Learner's data is not
    /// silently overwritten, and the defaults are used.
    pub fn load(&self) -> io::Result<Settings> {
        let text = match fs::read_to_string(&self.path) {
            Ok(text) => text,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Settings::default()),
            Err(e) => return Err(e),
        };
        match serde_json::from_str::<Settings>(&text) {
            Ok(settings) => Ok(settings),
            Err(_) => {
                let _ = fs::rename(&self.path, self.path.with_extension("json.bad"));
                Ok(Settings::default())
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
            remembered_sources: BTreeMap::from([("somegame".to_string(), "Some Game".to_string())]),
            marumori_study_list: StudyListChoice {
                enabled: true,
                list_key: "StudyLists/123".into(),
            },
        };
        let json: serde_json::Value = serde_json::to_value(&s).unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "serverUrl": "http://192.168.1.20:8080",
                "interfaceLanguage": "ja-furigana",
                "hotkeys": { "selectBox": "Ctrl+Alt+S", "repeatBox": "Alt+F2" },
                "audioDevice": "{0.0.0.00000000}.{abc}",
                "rememberedSources": { "somegame": "Some Game" },
                "marumoriStudyList": { "enabled": true, "listKey": "StudyLists/123" }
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
        assert_eq!(file.load().unwrap(), Settings::default());
        let s = Settings {
            server_url: "https://vjt.example.com".into(),
            interface_language: InterfaceLanguage::Ja,
            hotkeys: Hotkeys::default(),
            audio_device: String::new(),
            remembered_sources: BTreeMap::from([("game".to_string(), "出典".to_string())]),
            marumori_study_list: StudyListChoice::default(),
        };
        file.save(&s).unwrap();
        assert_eq!(file.load().unwrap(), s);
        assert!(!dir.join("settings.json.tmp").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_file_that_cannot_be_read_is_an_error_not_a_first_run() {
        let dir = temp_dir("unreadable");
        // A directory where the file should be: reading it fails, and it is not "not found".
        fs::create_dir_all(dir.join("settings.json")).unwrap();
        let file = SettingsFile::new(&dir);
        let err = file.load().unwrap_err();
        assert_ne!(err.kind(), io::ErrorKind::NotFound);
        assert!(dir.join("settings.json").exists(), "left where it was");
        assert!(!dir.join("settings.json.bad").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_corrupt_file_is_moved_aside_not_overwritten() {
        let dir = temp_dir("corrupt");
        fs::write(dir.join("settings.json"), "{ not json").unwrap();
        let file = SettingsFile::new(&dir);
        assert_eq!(file.load().unwrap(), Settings::default());
        assert!(dir.join("settings.json.bad").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn no_program_has_a_remembered_source_at_first() {
        assert!(Settings::default().remembered_sources.is_empty());
        // A file from before Sources were remembered still loads.
        let s: Settings = serde_json::from_str(r#"{"serverUrl":"http://a"}"#).unwrap();
        assert!(s.remembered_sources.is_empty());
    }

    #[test]
    fn a_program_is_remembered_by_its_lowercase_name() {
        let mut s = Settings::default();
        s.remember_source("  SomeGame ", "  Some Game  ").unwrap();
        assert_eq!(
            s.remembered_sources.get("somegame").map(String::as_str),
            Some("Some Game")
        );
        // The same program in another case is the same entry, and the newer edit wins.
        s.remember_source("somegame", "Some Game 2").unwrap();
        assert_eq!(s.remembered_sources.len(), 1);
        assert_eq!(s.remembered_sources["somegame"], "Some Game 2");
    }

    #[test]
    fn an_empty_source_can_be_remembered_as_no_source() {
        let mut s = Settings::default();
        s.remember_source("game", "   ").unwrap();
        assert_eq!(s.remembered_sources["game"], "");
    }

    #[test]
    fn a_source_or_program_that_cannot_be_kept_is_refused_and_changes_nothing() {
        let mut s = Settings::default();
        assert_eq!(
            s.remember_source("  ", "x").unwrap_err(),
            SourceMemoryError::NoProgram
        );
        assert_eq!(
            s.remember_source(&"p".repeat(129), "x").unwrap_err(),
            SourceMemoryError::ProgramTooLong
        );
        let long = "出".repeat(101);
        assert_eq!(
            s.remember_source("game", &long).unwrap_err(),
            SourceMemoryError::SourceTooLong
        );
        assert!(s.remembered_sources.is_empty());
        // The limit counts characters, not bytes: 100 kanji are fine.
        s.remember_source("game", &"出".repeat(100)).unwrap();
        assert!(s.remembered_sources.contains_key("game"));
    }

    #[test]
    fn saving_the_settings_window_keeps_what_the_picker_remembered() {
        let mut current = Settings::default();
        current.remember_source("game", "Some Game").unwrap();
        current.remember_study_list(true, "StudyLists/9").unwrap();
        // The window was opened before that, so what it sends has none (or an older one).
        let mut from_window = Settings {
            server_url: "http://new".into(),
            ..Settings::default()
        };
        from_window.remember_source("game", "Old").unwrap();
        let saved = from_window.keeping_picker_memory_of(&current);
        assert_eq!(saved.server_url, "http://new");
        assert_eq!(saved.remembered_sources, current.remembered_sources);
        assert_eq!(saved.marumori_study_list, current.marumori_study_list);
    }

    #[test]
    fn the_study_list_choice_starts_unticked_with_no_list_and_old_files_still_load() {
        assert_eq!(
            Settings::default().marumori_study_list,
            StudyListChoice {
                enabled: false,
                list_key: String::new()
            }
        );
        let s: Settings = serde_json::from_str(r#"{"serverUrl":"http://a"}"#).unwrap();
        assert!(!s.marumori_study_list.enabled);
        assert_eq!(s.marumori_study_list.list_key, "");
        // A file with only half the choice keeps the other half at its default.
        let s: Settings =
            serde_json::from_str(r#"{"marumoriStudyList":{"enabled":true}}"#).unwrap();
        assert!(s.marumori_study_list.enabled);
        assert_eq!(s.marumori_study_list.list_key, "");
    }

    #[test]
    fn the_study_list_choice_is_remembered_trimmed_and_replaced_whole() {
        let mut s = Settings::default();
        s.remember_study_list(true, "  StudyLists/42 ").unwrap();
        assert_eq!(
            s.marumori_study_list,
            StudyListChoice {
                enabled: true,
                list_key: "StudyLists/42".into()
            }
        );
        // Unticking keeps the list, so ticking it again starts on the same one.
        s.remember_study_list(false, "StudyLists/42").unwrap();
        assert!(!s.marumori_study_list.enabled);
        assert_eq!(s.marumori_study_list.list_key, "StudyLists/42");
        s.remember_study_list(false, "").unwrap();
        assert_eq!(s.marumori_study_list.list_key, "");
    }

    #[test]
    fn a_list_key_the_server_would_refuse_is_not_remembered() {
        let mut s = Settings::default();
        s.remember_study_list(true, "StudyLists/1").unwrap();
        assert_eq!(
            s.remember_study_list(true, &"k".repeat(101)).unwrap_err(),
            StudyListMemoryError::ListKeyTooLong
        );
        assert_eq!(s.marumori_study_list.list_key, "StudyLists/1");
        s.remember_study_list(true, &"k".repeat(100)).unwrap();
    }

    #[test]
    fn the_study_list_choice_survives_a_round_trip_through_the_file() {
        let dir = temp_dir("studylist");
        let file = SettingsFile::new(&dir);
        let mut s = Settings::default();
        s.remember_study_list(true, "StudyLists/7").unwrap();
        file.save(&s).unwrap();
        assert_eq!(
            file.load().unwrap().marumori_study_list,
            s.marumori_study_list
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn forgetting_goes_back_to_the_default_and_says_whether_there_was_one() {
        let mut s = Settings::default();
        s.remember_source("game", "Some Game").unwrap();
        s.remember_source("other", "Other").unwrap();
        assert!(s.forget_source("GAME").unwrap());
        assert!(!s.remembered_sources.contains_key("game"));
        assert!(s.remembered_sources.contains_key("other"));
        assert!(!s.forget_source("game").unwrap());
        assert_eq!(
            s.forget_source("").unwrap_err(),
            SourceMemoryError::NoProgram
        );
    }

    #[test]
    fn remembered_sources_survive_a_round_trip_through_the_file() {
        let dir = temp_dir("sources");
        let file = SettingsFile::new(&dir);
        let mut s = Settings::default();
        s.remember_source("game", "Some Game").unwrap();
        file.save(&s).unwrap();
        let mut back = file.load().unwrap();
        assert_eq!(back.remembered_sources["game"], "Some Game");
        back.forget_source("game").unwrap();
        file.save(&back).unwrap();
        assert!(file.load().unwrap().remembered_sources.is_empty());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_new_address_needs_the_token_again() {
        let old = "http://nas:8080";
        // Moving to another server with the saved token kept: ask for the token again.
        assert!(token_needed_again(old, "http://other:8080", true, true));
        assert!(token_needed_again(old, "https://nas:8080", true, true));
        assert!(token_needed_again(old, "http://nas:8080/sub", true, true));
        // The same address, however it is written, is no move.
        assert!(!token_needed_again(old, "http://nas:8080", true, true));
        assert!(!token_needed_again(old, "HTTP://NAS:8080/", true, true));
        // A token typed, or removed, or none saved: nothing to keep.
        assert!(!token_needed_again(old, "http://other:8080", false, true));
        assert!(!token_needed_again(old, "http://other:8080", true, false));
        // Setting the first address, or clearing it, is not a move.
        assert!(!token_needed_again("", "http://other:8080", true, true));
        assert!(!token_needed_again(old, "", true, true));
    }

    #[test]
    fn the_token_needed_issue_serialises_by_name() {
        let json = serde_json::to_value(SettingsIssue::TokenNeeded).unwrap();
        assert_eq!(json, serde_json::json!({ "field": "tokenNeeded" }));
    }

    #[test]
    fn the_token_is_never_part_of_the_settings_file() {
        let json = serde_json::to_string(&Settings::default())
            .unwrap()
            .to_lowercase();
        assert!(!json.contains("token"));
    }
}
