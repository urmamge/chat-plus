//! Login tokens live in the OS keyring (Windows Credential Manager, or the Secret Service on Linux), never in the settings file.

use serde::{de::DeserializeOwned, Serialize};
use std::sync::Mutex;

const SERVICE: &str = "Chat+";

pub fn load<T: DeserializeOwned>(name: &str) -> Option<T> {
    let e = keyring::Entry::new(SERVICE, name).ok()?;
    serde_json::from_str(&e.get_password().ok()?).ok()
}

/// Why the last login couldn't be saved, if it couldn't (e.g. no KWallet or GNOME Keyring
/// running). The login still works until Chat+ closes, and the Accounts page shows this.
static SAVE_ERROR: Mutex<Option<String>> = Mutex::new(None);

pub fn save<T: Serialize>(name: &str, v: &T) {
    let r = keyring::Entry::new(SERVICE, name)
        .and_then(|e| e.set_password(&serde_json::to_string(v).unwrap_or_default()));
    if let Err(e) = &r {
        eprintln!("couldn't save the {name} login: {e}");
    }
    *SAVE_ERROR.lock().unwrap() = r.err().map(|e| e.to_string());
}

pub fn save_error() -> Option<String> {
    SAVE_ERROR.lock().unwrap().clone()
}

pub fn delete(name: &str) {
    if let Ok(e) = keyring::Entry::new(SERVICE, name) {
        let _ = e.delete_credential();
    }
}
