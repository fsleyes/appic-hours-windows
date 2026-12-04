//! Where things live on disk.
//!
//! The app (its install folder and the project folder) never holds client data. The config
//! file stores *only paths*. It lives in its own "APPIC Hours" folder, separate from the Mac
//! app's "APPIC Hours Tracker", so the two never share settings by accident.

use crate::error::{Error, Result};
use serde::{Deserialize, Serialize};
use std::path::{Component, Path, PathBuf};

pub const APP_NAME: &str = "APPIC Hours";
pub const ENV_DATA_DIR: &str = "APPIC_TRACKER_DATA";
pub const DB_NAME: &str = "tracker.db";

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct AppConfig {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data_dir: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub export_dir: Option<String>,
}

fn home() -> PathBuf { dirs::home_dir().unwrap_or_else(|| PathBuf::from(".")) }

pub fn config_dir() -> PathBuf { dirs::config_dir().unwrap_or_else(|| home().join(".config")).join(APP_NAME) }
pub fn config_file() -> PathBuf { config_dir().join("config.json") }
pub fn default_data_dir() -> PathBuf { dirs::document_dir().unwrap_or_else(|| home().join("Documents")).join("APPIC Tracker Data") }

/// "~/x" → "/Users/me/x"
pub fn expand_tilde(p: &str) -> PathBuf {
    if p == "~" { return home(); }
    if let Some(rest) = p.strip_prefix("~/").or_else(|| p.strip_prefix("~\\")) { return home().join(rest); }
    PathBuf::from(p)
}

/// Folders that must never contain client data: the installed app's own folder (the .app
/// bundle on a Mac) and the source folder it was built from.
pub fn forbidden_dirs() -> Vec<PathBuf> {
    let mut dirs = vec![];
    if let Ok(exe) = std::env::current_exe() {
        let app = exe.ancestors().find(|a| a.extension().is_some_and(|e| e == "app")).map(Path::to_path_buf);
        if let Some(d) = app.or_else(|| exe.parent().map(Path::to_path_buf)) { dirs.push(d); }
    }
    if let Some(ws) = Path::new(env!("CARGO_MANIFEST_DIR")).parent() { dirs.push(ws.to_path_buf()); }
    dirs
}

/// Absolute, `.`/`..` removed, symlinks resolved for the part that exists.
pub fn normalize(p: &Path) -> PathBuf {
    let abs = if p.is_absolute() { p.to_path_buf() } else { std::env::current_dir().unwrap_or_default().join(p) };
    let mut clean = PathBuf::new();
    for c in abs.components() {
        match c {
            Component::ParentDir => { clean.pop(); }
            Component::CurDir => {}
            other => clean.push(other),
        }
    }
    // resolve the longest existing prefix
    let mut existing = clean.clone();
    let mut rest = vec![];
    while !existing.exists() {
        match (existing.file_name().map(|n| n.to_os_string()), existing.parent()) {
            (Some(n), Some(parent)) => { rest.push(n); existing = parent.to_path_buf(); }
            _ => break,
        }
    }
    let mut out = std::fs::canonicalize(&existing).unwrap_or(existing);
    for n in rest.into_iter().rev() { out.push(n); }
    strip_verbatim(out)
}

/// Windows' canonicalize returns `\\?\C:\...`; people (and other APIs) expect `C:\...`.
fn strip_verbatim(p: PathBuf) -> PathBuf {
    let s = p.to_string_lossy();
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") { return PathBuf::from(format!(r"\\{rest}")); }
    if let Some(rest) = s.strip_prefix(r"\\?\") { return PathBuf::from(rest); }
    p
}

fn key(p: &Path) -> String {
    let s = p.to_string_lossy().replace('\\', "/");
    let s = s.trim_end_matches('/').to_string();
    // Windows and macOS file systems are case-insensitive by default
    if cfg!(any(windows, target_os = "macos")) { s.to_lowercase() } else { s }
}

/// Reject folders inside the app's own folders.
pub fn validate(p: &Path, forbidden: &[PathBuf]) -> Result<PathBuf> {
    let n = normalize(p);
    let pk = key(&n);
    for f in forbidden {
        let fnorm = normalize(f);
        let fk = key(&fnorm);
        if pk == fk || pk.starts_with(&format!("{fk}/")) {
            return Err(Error::validation(format!(
                "Choose a folder outside the app ({}) so the app files never contain client information.", fnorm.display())));
        }
    }
    Ok(n)
}

impl AppConfig {
    pub fn is_configured(&self) -> bool { std::env::var_os(ENV_DATA_DIR).is_some() || self.data_dir.is_some() }

    pub fn data_path(&self) -> PathBuf {
        if let Ok(env) = std::env::var(ENV_DATA_DIR) { return expand_tilde(&env); }
        match &self.data_dir { Some(d) => expand_tilde(d), None => default_data_dir() }
    }
    pub fn db_path(&self) -> PathBuf { self.data_path().join(DB_NAME) }
    pub fn backup_path(&self) -> PathBuf { self.data_path().join("backups") }
    pub fn export_path(&self) -> PathBuf {
        match &self.export_dir { Some(e) => expand_tilde(e), None => self.data_path().join("exports") }
    }

    /// Create the data and backup folders. Only for a new database: reopening one never creates
    /// folders, so a moved or disconnected data folder shows up as missing rather than as a blank
    /// tracker. The export folder is created when you export, so an unreachable one can't block your data.
    pub fn ensure_dirs(&self) -> Result<()> {
        for d in [self.data_path(), self.backup_path()] { std::fs::create_dir_all(d)?; }
        Ok(())
    }

    pub fn load_from(file: &Path) -> AppConfig {
        std::fs::read(file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }
    pub fn load() -> AppConfig { Self::load_from(&config_file()) }

    pub fn save_to(&self, file: &Path) -> Result<()> {
        let forbidden = forbidden_dirs();
        if let Some(d) = &self.data_dir { validate(&expand_tilde(d), &forbidden)?; }
        if let Some(e) = &self.export_dir { validate(&expand_tilde(e), &forbidden)?; }
        if let Some(dir) = file.parent() { std::fs::create_dir_all(dir)?; }
        let json = serde_json::to_string_pretty(self).map_err(|e| Error::other(e.to_string()))?;
        let tmp = file.with_extension("json.tmp");
        std::fs::write(&tmp, json)?;
        std::fs::rename(&tmp, file)?;
        Ok(())
    }
    pub fn save(&self) -> Result<()> { self.save_to(&config_file()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn forbidden_folders() {
        let base = std::env::temp_dir().join("appic-cfg-test");
        let app = base.join("App");
        assert!(validate(&app.join("data"), &[app.clone()]).is_err());
        assert!(validate(&app, &[app.clone()]).is_err());
        assert!(validate(&base.join("Apple"), &[app.clone()]).is_ok());
        assert!(validate(&app.join("x/../../elsewhere"), &[app.clone()]).is_ok());
    }
}
