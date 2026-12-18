//! Where the Device Token lives: the Windows Credential Manager, never a plain file.
//!
//! [`SecretStore`] is the seam. The app uses [`KeyringStore`]; tests use [`MemoryStore`].
//! The token is read once and kept in memory by [`TokenCache`], so a capture does not wait on
//! the credential store, and it is never logged: `Debug` for the cache prints no value.

use std::fmt;
use std::sync::Mutex;

/// The service name the credential is filed under, so the Learner can find (and remove) it in
/// Windows' Credential Manager.
pub const SERVICE: &str = "Virtual Japan Tutor Scanner";
const ACCOUNT: &str = "device-token";

#[derive(Debug, PartialEq, Eq)]
pub struct SecretError(pub String);

impl fmt::Display for SecretError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "the credential store failed: {}", self.0)
    }
}

impl std::error::Error for SecretError {}

pub trait SecretStore: Send + Sync {
    fn get(&self) -> Result<Option<String>, SecretError>;
    fn set(&self, secret: &str) -> Result<(), SecretError>;
    fn delete(&self) -> Result<(), SecretError>;
}

/// The platform credential store (Credential Manager on Windows).
pub struct KeyringStore;

impl KeyringStore {
    fn entry() -> Result<keyring::Entry, SecretError> {
        keyring::Entry::new(SERVICE, ACCOUNT).map_err(|e| SecretError(e.to_string()))
    }
}

impl SecretStore for KeyringStore {
    fn get(&self) -> Result<Option<String>, SecretError> {
        match Self::entry()?.get_password() {
            Ok(secret) => Ok(Some(secret)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(SecretError(e.to_string())),
        }
    }

    fn set(&self, secret: &str) -> Result<(), SecretError> {
        Self::entry()?
            .set_password(secret)
            .map_err(|e| SecretError(e.to_string()))
    }

    fn delete(&self) -> Result<(), SecretError> {
        match Self::entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(SecretError(e.to_string())),
        }
    }
}

/// A store that keeps the secret in memory (tests).
#[cfg(test)]
#[derive(Default)]
pub struct MemoryStore(Mutex<Option<String>>);

#[cfg(test)]
impl SecretStore for MemoryStore {
    fn get(&self) -> Result<Option<String>, SecretError> {
        Ok(self.0.lock().unwrap().clone())
    }
    fn set(&self, secret: &str) -> Result<(), SecretError> {
        *self.0.lock().unwrap() = Some(secret.to_string());
        Ok(())
    }
    fn delete(&self) -> Result<(), SecretError> {
        *self.0.lock().unwrap() = None;
        Ok(())
    }
}

/// The token as the rest of the app sees it: read once, written through.
pub struct TokenCache {
    store: Box<dyn SecretStore>,
    loaded: Mutex<Option<Option<String>>>,
}

impl fmt::Debug for TokenCache {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("TokenCache(..)")
    }
}

/// Tokens are pasted from a web page; trim the whitespace a copy brings along.
pub fn clean_token(raw: &str) -> &str {
    raw.trim()
}

impl TokenCache {
    pub fn new(store: Box<dyn SecretStore>) -> Self {
        Self {
            store,
            loaded: Mutex::new(None),
        }
    }

    /// The token, or `None` when none is saved.
    pub fn get(&self) -> Result<Option<String>, SecretError> {
        let mut loaded = self.loaded.lock().unwrap();
        if let Some(cached) = loaded.as_ref() {
            return Ok(cached.clone());
        }
        let token = self.store.get()?;
        *loaded = Some(token.clone());
        Ok(token)
    }

    pub fn has(&self) -> bool {
        matches!(self.get(), Ok(Some(_)))
    }

    /// Saves a token; an empty one removes it.
    pub fn set(&self, raw: &str) -> Result<(), SecretError> {
        let token = clean_token(raw);
        if token.is_empty() {
            return self.clear();
        }
        self.store.set(token)?;
        *self.loaded.lock().unwrap() = Some(Some(token.to_string()));
        Ok(())
    }

    pub fn clear(&self) -> Result<(), SecretError> {
        self.store.delete()?;
        *self.loaded.lock().unwrap() = Some(None);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn a_saved_token_is_trimmed_and_read_back() {
        let cache = TokenCache::new(Box::new(MemoryStore::default()));
        assert_eq!(cache.get().unwrap(), None);
        assert!(!cache.has());
        cache.set("  vjt_abc123\r\n").unwrap();
        assert_eq!(cache.get().unwrap().as_deref(), Some("vjt_abc123"));
        assert!(cache.has());
    }

    #[test]
    fn saving_an_empty_token_removes_it() {
        let cache = TokenCache::new(Box::new(MemoryStore::default()));
        cache.set("secret").unwrap();
        cache.set("   ").unwrap();
        assert_eq!(cache.get().unwrap(), None);
    }

    #[test]
    fn clearing_removes_the_token() {
        let cache = TokenCache::new(Box::new(MemoryStore::default()));
        cache.set("secret").unwrap();
        cache.clear().unwrap();
        assert!(!cache.has());
    }

    struct CountingStore {
        reads: Arc<AtomicUsize>,
    }

    impl SecretStore for CountingStore {
        fn get(&self) -> Result<Option<String>, SecretError> {
            self.reads.fetch_add(1, Ordering::SeqCst);
            Ok(Some("from-store".into()))
        }
        fn set(&self, _: &str) -> Result<(), SecretError> {
            Ok(())
        }
        fn delete(&self) -> Result<(), SecretError> {
            Ok(())
        }
    }

    #[test]
    fn the_store_is_read_once() {
        let reads = Arc::new(AtomicUsize::new(0));
        let cache = TokenCache::new(Box::new(CountingStore {
            reads: reads.clone(),
        }));
        assert_eq!(cache.get().unwrap().as_deref(), Some("from-store"));
        assert_eq!(cache.get().unwrap().as_deref(), Some("from-store"));
        assert_eq!(reads.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn debug_output_never_shows_the_token() {
        let cache = TokenCache::new(Box::new(MemoryStore::default()));
        cache.set("super-secret-value").unwrap();
        assert!(!format!("{cache:?}").contains("super-secret-value"));
    }
}
