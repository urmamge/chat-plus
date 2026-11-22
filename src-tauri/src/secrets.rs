//! Login tokens live in the OS keyring (Windows Credential Manager, or the Secret Service on Linux), never in the settings file.

use serde::{de::DeserializeOwned, Serialize};

const SERVICE: &str = "Chat+";

pub fn load<T: DeserializeOwned>(name: &str) -> Option<T> {
    let e = keyring::Entry::new(SERVICE, name).ok()?;
    serde_json::from_str(&e.get_password().ok()?).ok()
}

pub fn save<T: Serialize>(name: &str, v: &T) {
    if let (Ok(e), Ok(s)) = (keyring::Entry::new(SERVICE, name), serde_json::to_string(v)) {
        let _ = e.set_password(&s);
    }
}

pub fn delete(name: &str) {
    if let Ok(e) = keyring::Entry::new(SERVICE, name) {
        let _ = e.delete_credential();
    }
}
