//! Opens a MaruMori page in the Learner's default browser, for the picker's "Open on MaruMori"
//! buttons (ADR 0018).
//!
//! The picker shows the addresses the server gave, so the Rust side checks each one before
//! handing it to Windows: only an `https://marumori.io/...` address is opened, so a page cannot
//! use this command to start anything else.

use reqwest::Url;

/// The one site the picker may open.
pub const MARUMORI_HOST: &str = "marumori.io";

/// Why an address was not opened.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum OpenError {
    /// Not an `https://marumori.io/...` address.
    NotMaruMori,
    /// Windows would not open it.
    Failed(String),
}

impl std::fmt::Display for OpenError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            OpenError::NotMaruMori => {
                write!(f, "only pages on https://{MARUMORI_HOST}/ are opened")
            }
            OpenError::Failed(why) => write!(f, "the page could not be opened: {why}"),
        }
    }
}

/// Checks that `input` is an address on MaruMori's website and returns it written canonically.
///
/// Anything else is refused: another scheme, another host (a look-alike, a sub-domain, or
/// MaruMori's name used as a user name), credentials, a port, or characters a URL parser would
/// quietly drop or rewrite (tabs, line breaks, backslashes) or that no address has (spaces,
/// control characters).
pub fn validate_marumori_url(input: &str) -> Result<Url, OpenError> {
    // A backslash is no part of an address the server writes, and the parser would read it as
    // a slash.
    let odd = |c: char| c.is_control() || c.is_whitespace() || c == '\\';
    if input.is_empty() || input.chars().any(odd) {
        return Err(OpenError::NotMaruMori);
    }
    let url = Url::parse(input).map_err(|_| OpenError::NotMaruMori)?;
    let on_marumori = url.scheme() == "https"
        && url.host_str() == Some(MARUMORI_HOST)
        && url.username().is_empty()
        && url.password().is_none()
        // An explicit 443 is dropped by the parser, so any port left is another one.
        && url.port().is_none();
    if on_marumori {
        Ok(url)
    } else {
        Err(OpenError::NotMaruMori)
    }
}

/// Opens a MaruMori page in the default browser.
pub fn open_marumori_url(input: &str) -> Result<(), OpenError> {
    let url = validate_marumori_url(input)?;
    open_in_browser(url.as_str())
}

#[cfg(windows)]
fn open_in_browser(url: &str) -> Result<(), OpenError> {
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    use windows::core::{HSTRING, PCWSTR, w};

    // The "open" verb on an https address starts the default browser. By the documented
    // contract a result above 32 is success.
    let result = unsafe {
        ShellExecuteW(
            None,
            w!("open"),
            &HSTRING::from(url),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    if result.0 as usize > 32 {
        Ok(())
    } else {
        Err(OpenError::Failed(format!(
            "Windows answered {}",
            result.0 as usize
        )))
    }
}

#[cfg(not(windows))]
fn open_in_browser(_url: &str) -> Result<(), OpenError> {
    Err(OpenError::Failed("the Scanner only runs on Windows".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_addresses_the_server_gives_are_accepted() {
        // A word's page, and the dictionary search for a spelling, as the server writes them.
        for ok in [
            "https://marumori.io/dictionary/vocabulary/37438?form=%E9%A3%9F%E3%81%B9%E3%82%8B",
            "https://marumori.io/dictionary/search?q=%E7%8C%AB",
            "https://marumori.io",
            "https://marumori.io/",
            "https://MARUMORI.IO/dictionary/search?q=a",
            "https://marumori.io:443/dictionary/search?q=a",
        ] {
            assert!(validate_marumori_url(ok).is_ok(), "{ok} should be accepted");
        }
    }

    #[test]
    fn the_address_is_handed_on_canonically() {
        let url = validate_marumori_url("https://MARUMORI.IO:443/dictionary/search?q=猫").unwrap();
        assert_eq!(
            url.as_str(),
            "https://marumori.io/dictionary/search?q=%E7%8C%AB"
        );
    }

    #[test]
    fn another_scheme_is_refused() {
        for bad in [
            "http://marumori.io/",
            "file:///C:/Windows/System32/calc.exe",
            "javascript:alert(1)",
            "ftp://marumori.io/",
            "ms-settings:",
            "calc.exe",
            "C:\\Windows\\System32\\calc.exe",
            "//marumori.io/",
            "marumori.io",
        ] {
            assert_eq!(
                validate_marumori_url(bad),
                Err(OpenError::NotMaruMori),
                "{bad} should be refused"
            );
        }
    }

    #[test]
    fn another_host_is_refused() {
        for bad in [
            "https://evil.example.com/",
            "https://marumori.io.evil.example.com/",
            "https://evilmarumori.io/",
            "https://www.marumori.io/",
            "https://api.marumori.io/",
            "https://marumori.io@evil.example.com/",
            "https://marumori.io:pw@marumori.io/",
            "https://user@marumori.io/",
            "https://marumori.io:8443/",
            "https://marumori.io\\@evil.example.com/",
            "https://xn--marumor-5za.io/",
            "https://маrumori.io/",
            "https://127.0.0.1/",
            "https://[::1]/",
        ] {
            assert_eq!(
                validate_marumori_url(bad),
                Err(OpenError::NotMaruMori),
                "{bad} should be refused"
            );
        }
    }

    #[test]
    fn an_address_with_spaces_or_control_characters_is_refused() {
        for bad in [
            "",
            " ",
            " https://marumori.io/",
            "https://marumori.io/ ",
            "https://marumori.io/a b",
            "https://marumori.io/\n",
            "https://marumori.io/\r\nHost: evil",
            "https://marumori\t.io/",
            "https://mar\numori.io/",
            "https://marumori.io/\u{0}",
        ] {
            assert_eq!(
                validate_marumori_url(bad),
                Err(OpenError::NotMaruMori),
                "{bad:?} should be refused"
            );
        }
    }

    #[test]
    fn a_refused_address_never_reaches_windows() {
        // `open_marumori_url` validates first, so this fails the same way on every platform.
        assert_eq!(
            open_marumori_url("https://evil.example.com/"),
            Err(OpenError::NotMaruMori)
        );
    }
}
