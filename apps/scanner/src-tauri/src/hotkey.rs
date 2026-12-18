//! Hotkey strings: what the Learner may choose, and how they are written down.
//!
//! The settings file keeps a hotkey as text such as `Ctrl+Alt+S`. [`normalize`] accepts the
//! ways a person (or the settings window's recorder) might spell one and returns the single
//! canonical spelling, or says why it cannot be used. The canonical text is what the
//! global-shortcut plugin parses, so a hotkey that passes here registers the way it reads.

use std::fmt;

/// Why a hotkey was refused. The settings window shows its own words for each.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum HotkeyError {
    /// Nothing was entered.
    Empty,
    /// A modifier is missing: a bare letter would steal typing from every program.
    NeedsModifier,
    /// Only modifiers, no key.
    NoKey,
    /// More than one key besides the modifiers ("Ctrl+A+B").
    TwoKeys,
    /// A key this app does not offer.
    UnknownKey(String),
    /// "Ctrl+Ctrl+S".
    RepeatedModifier(String),
}

impl fmt::Display for HotkeyError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            HotkeyError::Empty => write!(f, "no keys given"),
            HotkeyError::NeedsModifier => write!(f, "needs Ctrl, Alt or Win as well as a key"),
            HotkeyError::NoKey => write!(f, "needs a key as well as the modifiers"),
            HotkeyError::TwoKeys => write!(f, "has more than one key"),
            HotkeyError::UnknownKey(k) => write!(f, "does not offer the key {k:?}"),
            HotkeyError::RepeatedModifier(m) => write!(f, "names {m} twice"),
        }
    }
}

impl std::error::Error for HotkeyError {}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Modifier {
    Ctrl,
    Alt,
    Shift,
    Super,
}

impl Modifier {
    fn parse(token: &str) -> Option<Modifier> {
        match token.to_ascii_lowercase().as_str() {
            "ctrl" | "control" => Some(Modifier::Ctrl),
            "alt" | "option" => Some(Modifier::Alt),
            "shift" => Some(Modifier::Shift),
            "super" | "win" | "windows" | "meta" | "cmd" | "command" => Some(Modifier::Super),
            _ => None,
        }
    }

    fn name(self) -> &'static str {
        match self {
            Modifier::Ctrl => "Ctrl",
            Modifier::Alt => "Alt",
            Modifier::Shift => "Shift",
            Modifier::Super => "Super",
        }
    }
}

/// Named keys that are not a letter, a digit or an F key, with their canonical spelling.
const NAMED_KEYS: &[(&str, &str)] = &[
    ("space", "Space"),
    ("enter", "Enter"),
    ("return", "Enter"),
    ("tab", "Tab"),
    ("backspace", "Backspace"),
    ("insert", "Insert"),
    ("delete", "Delete"),
    ("del", "Delete"),
    ("home", "Home"),
    ("end", "End"),
    ("pageup", "PageUp"),
    ("pagedown", "PageDown"),
    ("arrowup", "ArrowUp"),
    ("up", "ArrowUp"),
    ("arrowdown", "ArrowDown"),
    ("down", "ArrowDown"),
    ("arrowleft", "ArrowLeft"),
    ("left", "ArrowLeft"),
    ("arrowright", "ArrowRight"),
    ("right", "ArrowRight"),
];

fn canonical_key(token: &str) -> Option<String> {
    let lower = token.to_ascii_lowercase();
    let mut chars = lower.chars();
    if let (Some(c), None) = (chars.next(), chars.next()) {
        if c.is_ascii_alphabetic() {
            return Some(c.to_ascii_uppercase().to_string());
        }
        if c.is_ascii_digit() {
            return Some(c.to_string());
        }
    }
    if let Some(n) = lower.strip_prefix('f').and_then(|n| n.parse::<u8>().ok())
        && (1..=24).contains(&n)
        && lower == format!("f{n}")
    {
        return Some(format!("F{n}"));
    }
    NAMED_KEYS
        .iter()
        .find(|(name, _)| *name == lower)
        .map(|(_, canonical)| (*canonical).to_string())
}

/// Parses a hotkey and writes it canonically: modifiers in the order Ctrl, Alt, Shift, Super,
/// then the key, joined by `+`. `ctrl + alt + s` becomes `Ctrl+Alt+S`.
pub fn normalize(text: &str) -> Result<String, HotkeyError> {
    if text.trim().is_empty() {
        return Err(HotkeyError::Empty);
    }
    let mut modifiers: Vec<Modifier> = Vec::new();
    let mut key: Option<String> = None;
    for raw in text.split('+') {
        let token = raw.trim();
        if token.is_empty() {
            // "Ctrl++" or a stray separator: nothing to read between the plusses.
            return Err(HotkeyError::UnknownKey(String::new()));
        }
        if let Some(m) = Modifier::parse(token) {
            if modifiers.contains(&m) {
                return Err(HotkeyError::RepeatedModifier(m.name().to_string()));
            }
            modifiers.push(m);
            continue;
        }
        let canonical =
            canonical_key(token).ok_or_else(|| HotkeyError::UnknownKey(token.to_string()))?;
        if key.replace(canonical).is_some() {
            return Err(HotkeyError::TwoKeys);
        }
    }
    let key = key.ok_or(HotkeyError::NoKey)?;
    // Shift alone only changes which character a key types, so it does not make a hotkey.
    if !modifiers
        .iter()
        .any(|m| matches!(m, Modifier::Ctrl | Modifier::Alt | Modifier::Super))
    {
        return Err(HotkeyError::NeedsModifier);
    }
    modifiers.sort();
    let mut out: Vec<&str> = modifiers.iter().map(|m| m.name()).collect();
    out.push(&key);
    Ok(out.join("+"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::str::FromStr;
    use tauri_plugin_global_shortcut::Shortcut;

    #[test]
    fn the_defaults_are_already_canonical() {
        assert_eq!(normalize("Ctrl+Alt+S").unwrap(), "Ctrl+Alt+S");
        assert_eq!(normalize("Ctrl+Alt+D").unwrap(), "Ctrl+Alt+D");
    }

    #[test]
    fn spelling_and_order_are_normalised() {
        assert_eq!(normalize("ctrl + alt + s").unwrap(), "Ctrl+Alt+S");
        // The order the Learner types them in does not matter.
        assert_eq!(normalize("s+alt+control").unwrap(), "Ctrl+Alt+S");
    }

    #[test]
    fn modifiers_are_ordered_and_aliases_folded() {
        assert_eq!(
            normalize("Shift+Win+Alt+Ctrl+F5").unwrap(),
            "Ctrl+Alt+Shift+Super+F5"
        );
        assert_eq!(normalize("meta+ctrl+Left").unwrap(), "Ctrl+Super+ArrowLeft");
        assert_eq!(normalize("CTRL+ALT+pageup").unwrap(), "Ctrl+Alt+PageUp");
    }

    #[test]
    fn a_hotkey_needs_a_real_modifier() {
        assert_eq!(normalize("S").unwrap_err(), HotkeyError::NeedsModifier);
        assert_eq!(
            normalize("Shift+S").unwrap_err(),
            HotkeyError::NeedsModifier
        );
        assert_eq!(normalize("F5").unwrap_err(), HotkeyError::NeedsModifier);
        assert!(normalize("Alt+F5").is_ok());
    }

    #[test]
    fn missing_or_doubled_keys_are_refused() {
        assert_eq!(normalize("").unwrap_err(), HotkeyError::Empty);
        assert_eq!(normalize("   ").unwrap_err(), HotkeyError::Empty);
        assert_eq!(normalize("Ctrl+Alt").unwrap_err(), HotkeyError::NoKey);
        assert_eq!(normalize("Ctrl+A+B").unwrap_err(), HotkeyError::TwoKeys);
        assert_eq!(
            normalize("Ctrl+Ctrl+S").unwrap_err(),
            HotkeyError::RepeatedModifier("Ctrl".into())
        );
    }

    #[test]
    fn unknown_keys_are_named_in_the_error() {
        assert_eq!(
            normalize("Ctrl+Banana").unwrap_err(),
            HotkeyError::UnknownKey("Banana".into())
        );
        assert_eq!(
            normalize("Ctrl+F25").unwrap_err(),
            HotkeyError::UnknownKey("F25".into())
        );
        assert_eq!(
            normalize("Ctrl+F0").unwrap_err(),
            HotkeyError::UnknownKey("F0".into())
        );
        assert!(matches!(
            normalize("Ctrl++").unwrap_err(),
            HotkeyError::UnknownKey(_)
        ));
        // Escape belongs to the overlay (it cancels), so it is not offered.
        assert!(matches!(
            normalize("Ctrl+Esc").unwrap_err(),
            HotkeyError::UnknownKey(_)
        ));
    }

    #[test]
    fn every_key_this_app_offers_parses_in_the_shortcut_plugin() {
        let mut keys: Vec<String> = ('A'..='Z').map(String::from).collect();
        keys.extend((0..=9).map(|d| d.to_string()));
        keys.extend((1..=24).map(|n| format!("F{n}")));
        keys.extend(
            NAMED_KEYS
                .iter()
                .map(|(_, canonical)| (*canonical).to_string()),
        );
        for key in keys {
            let text = normalize(&format!("ctrl+alt+shift+super+{key}")).unwrap();
            assert!(
                Shortcut::from_str(&text).is_ok(),
                "the plugin cannot parse {text}"
            );
        }
    }
}
