//! Where OwlCommander keeps its data (ADR 0078): per-user folders
//! (`%APPDATA%` / `%LOCALAPPDATA%`), or `<exe_dir>\Data\` in portable mode,
//! plus the copy-first, verified, idempotent migration between the two.
//!
//! Portable mode is detected explicitly (env switch or `portable.flag`), never
//! from the install path and never from a `Data\` folder alone: v0.1.x left
//! `Data\` folders (and tailcat uses `Data\runtime\`) beside exes that must
//! stay per-user. The Setup edition (`unins000.exe` beside the exe) always
//! keeps the per-user folders.

use anyhow::{Context as _, Result};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Read as _;
use std::path::{Path, PathBuf};

/// Marker that turns a folder into a portable install (decision 0024).
pub const PORTABLE_MARKER: &str = "portable.flag";
/// Data folder beside the exe in portable mode.
pub const PORTABLE_DATA_DIR: &str = "Data";
/// Migration bookkeeping inside `Data\`.
pub const MIGRATION_STATE_FILE: &str = "migration.json";
/// Cache sub-folders that may be migrated (`includeCaches`).
pub const CACHE_DIRS: [&str; 2] = ["search-index-v1", "icon-cache-v2"];
/// Files up to this size get a CRC-32 comparison after copying.
const VERIFY_CRC_MAX_BYTES: u64 = 16 * 1024 * 1024;
/// Where a first migration parks portable files it replaces.
pub const PRE_MIGRATION_DIR: &str = "pre-migration";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum DataMode {
    Portable,
    PerUser,
}

/// Resolved data locations.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DataLayout {
    pub mode: DataMode,
    /// Settings, session, bookmarks, keymap, yazi.toml.
    pub config_dir: PathBuf,
    /// Search index and icon cache parent.
    pub cache_dir: PathBuf,
    pub exe_dir: PathBuf,
    /// Which rule decided (`env-off`, `setup`, `env-on`, `marker`, `default`).
    pub reason: &'static str,
}

fn per_user_dirs(env: &dyn Fn(&str) -> Option<String>) -> (PathBuf, PathBuf) {
    let fallback = std::env::temp_dir();
    let roaming = env("APPDATA")
        .filter(|v| !v.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| fallback.clone());
    let local = env("LOCALAPPDATA")
        .filter(|v| !v.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or(fallback);
    (roaming.join("OwlCommander"), local.join("OwlCommander"))
}

/// Pure layout resolution (see the ADR 0078 rule table).
pub fn resolve_layout_in(exe_dir: &Path, env: &dyn Fn(&str) -> Option<String>) -> DataLayout {
    let switch = env("OWL_PORTABLE").map(|v| v.trim().to_ascii_lowercase());
    let per_user = |reason: &'static str| {
        let (config_dir, cache_dir) = per_user_dirs(env);
        DataLayout {
            mode: DataMode::PerUser,
            config_dir,
            cache_dir,
            exe_dir: exe_dir.to_path_buf(),
            reason,
        }
    };
    let portable = |reason: &'static str| {
        let data = exe_dir.join(PORTABLE_DATA_DIR);
        DataLayout {
            mode: DataMode::Portable,
            config_dir: data.clone(),
            cache_dir: data,
            exe_dir: exe_dir.to_path_buf(),
            reason,
        }
    };
    if matches!(switch.as_deref(), Some("0" | "false" | "off" | "no")) {
        return per_user("env-off");
    }
    if exe_dir.join("unins000.exe").is_file() {
        return per_user("setup");
    }
    if matches!(switch.as_deref(), Some("1" | "true" | "on" | "yes")) {
        return portable("env-on");
    }
    if exe_dir.join(PORTABLE_MARKER).is_file() {
        return portable("marker");
    }
    // A bare Data\ folder is not a switch (see the module docs).
    per_user("default")
}

/// Directory of the running exe (the bridge runs inside `OwlCommander.exe`).
pub fn exe_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf))
        .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")))
}

/// The layout for this process. Unit tests always resolve per-user, so they
/// never read or write a `Data\` folder beside the test binary.
pub fn layout() -> DataLayout {
    let env = |k: &str| std::env::var(k).ok();
    if cfg!(test) {
        let (config_dir, cache_dir) = per_user_dirs(&env);
        return DataLayout {
            mode: DataMode::PerUser,
            config_dir,
            cache_dir,
            exe_dir: exe_dir(),
            reason: "default",
        };
    }
    resolve_layout_in(&exe_dir(), &env)
}

/// Settings directory (created on demand).
pub fn config_dir() -> PathBuf {
    let dir = layout().config_dir;
    let _ = fs::create_dir_all(&dir);
    dir
}

/// Parent of the search index and icon cache.
pub fn cache_dir() -> PathBuf {
    layout().cache_dir
}

/// The per-user folders a portable install can migrate from.
pub fn legacy_per_user_dirs() -> (PathBuf, PathBuf) {
    per_user_dirs(&|k: &str| std::env::var(k).ok())
}

// --- Migration --------------------------------------------------------------

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MigrationState {
    #[serde(default)]
    pub offered: bool,
    #[serde(default)]
    pub completed: bool,
    #[serde(default)]
    pub dismissed: bool,
    #[serde(default)]
    pub last_run: Option<String>,
}

pub fn load_migration_state(data_dir: &Path) -> MigrationState {
    fs::read_to_string(data_dir.join(MIGRATION_STATE_FILE))
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

pub fn save_migration_state(data_dir: &Path, state: &MigrationState) -> Result<()> {
    fs::create_dir_all(data_dir)?;
    let raw = serde_json::to_string_pretty(state)?;
    fs::write(data_dir.join(MIGRATION_STATE_FILE), raw)
        .with_context(|| format!("write {}", data_dir.join(MIGRATION_STATE_FILE).display()))
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MigratedItem {
    /// `config\…` or `cache\…` relative path.
    pub rel: String,
    pub bytes: u64,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkippedItem {
    pub rel: String,
    /// `exists` (already in Data\, never overwritten) or `cache-excluded`.
    pub reason: String,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FailedItem {
    pub rel: String,
    pub error: String,
}

#[derive(Clone, Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MigrationReport {
    pub copied: Vec<MigratedItem>,
    pub skipped: Vec<SkippedItem>,
    pub failed: Vec<FailedItem>,
    /// Files Data\ already had (defaults written before the first migration)
    /// that were backed up to `Data\pre-migration\` and replaced.
    pub replaced: Vec<String>,
    pub bytes: u64,
    /// Where the untouched originals still are.
    pub sources: Vec<String>,
    pub target: String,
    pub completed: bool,
}

fn crc_of(path: &Path) -> Result<u32> {
    let mut f = fs::File::open(path)?;
    let mut h = crc32fast::Hasher::new();
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(h.finalize())
}

/// Copy one file and verify it; a copy that does not verify is removed again.
fn copy_verified(src: &Path, dst: &Path) -> Result<u64> {
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent).with_context(|| format!("create {}", parent.display()))?;
    }
    let bytes = fs::copy(src, dst).with_context(|| format!("copy to {}", dst.display()))?;
    let verify = (|| -> Result<()> {
        let src_len = fs::metadata(src)?.len();
        let dst_len = fs::metadata(dst)?.len();
        if src_len != dst_len {
            anyhow::bail!("size mismatch ({src_len} vs {dst_len})");
        }
        if src_len <= VERIFY_CRC_MAX_BYTES && crc_of(src)? != crc_of(dst)? {
            anyhow::bail!("checksum mismatch");
        }
        Ok(())
    })();
    if let Err(e) = verify {
        let _ = fs::remove_file(dst);
        return Err(e.context("verify copy"));
    }
    Ok(bytes)
}

fn walk_files(root: &Path, rel: &Path, out: &mut Vec<PathBuf>) {
    let Ok(rd) = fs::read_dir(root.join(rel)) else {
        return;
    };
    let mut entries: Vec<_> = rd.flatten().collect();
    entries.sort_by_key(|e| e.file_name());
    for e in entries {
        let name = e.file_name();
        let child = rel.join(&name);
        match e.file_type() {
            Ok(t) if t.is_dir() => walk_files(root, &child, out),
            Ok(t) if t.is_file() => out.push(child),
            _ => {}
        }
    }
}

fn rel_label(prefix: &str, rel: &Path) -> String {
    format!("{prefix}\\{}", rel.to_string_lossy())
}

fn same_content(a: &Path, b: &Path) -> bool {
    match (fs::metadata(a), fs::metadata(b)) {
        (Ok(x), Ok(y)) if x.is_file() && y.is_file() && x.len() == y.len() => {
            matches!((crc_of(a), crc_of(b)), (Ok(p), Ok(q)) if p == q)
        }
        _ => false,
    }
}

/// How a migration treats files Data\ already has.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ExistingPolicy {
    /// After a completed migration: never overwrite (`exists`).
    Keep,
    /// First migration: identical files are skipped; different ones (the
    /// defaults the app saved on its first portable start) are backed up to
    /// `backup_root` and replaced.
    BackupAndReplace,
}

/// Copy-first migration of one tree. `exclude_top` names top-level entries
/// to leave out (reported once as `cache-excluded`).
pub fn migrate_tree(
    src_root: &Path,
    dst_root: &Path,
    prefix: &str,
    exclude_top: &[&str],
    policy: ExistingPolicy,
    backup_root: &Path,
    report: &mut MigrationReport,
) {
    if !src_root.is_dir() {
        return;
    }
    // A per-user folder can never be its own destination (a portable install
    // pointed at %APPDATA% by OWL_PORTABLE tricks must not copy onto itself).
    if let (Ok(a), Ok(b)) = (src_root.canonicalize(), dst_root.canonicalize())
        && a == b
    {
        return;
    }
    for top in exclude_top {
        if src_root.join(top).exists() {
            report.skipped.push(SkippedItem {
                rel: rel_label(prefix, Path::new(top)),
                reason: "cache-excluded".into(),
            });
        }
    }
    let mut files = Vec::new();
    walk_files(src_root, Path::new(""), &mut files);
    for rel in files {
        let top = rel
            .components()
            .next()
            .map(|c| c.as_os_str().to_string_lossy().to_string())
            .unwrap_or_default();
        if exclude_top.iter().any(|x| x.eq_ignore_ascii_case(&top)) {
            continue;
        }
        // Never migrate our own bookkeeping or an older backup.
        if rel == Path::new(MIGRATION_STATE_FILE) || top.eq_ignore_ascii_case(PRE_MIGRATION_DIR) {
            continue;
        }
        let src = src_root.join(&rel);
        let dst = dst_root.join(&rel);
        let label = rel_label(prefix, &rel);
        if dst.exists() {
            if policy == ExistingPolicy::Keep || !dst.is_file() || same_content(&src, &dst) {
                report.skipped.push(SkippedItem {
                    rel: label,
                    reason: "exists".into(),
                });
                continue;
            }
            let backup = backup_root.join(prefix).join(&rel);
            let parked = backup
                .parent()
                .map(fs::create_dir_all)
                .transpose()
                .and_then(|_| fs::copy(&dst, &backup).map(|_| ()));
            if let Err(e) = parked {
                report.failed.push(FailedItem {
                    rel: label,
                    error: format!("back up existing portable file: {e}"),
                });
                continue;
            }
            report.replaced.push(label.clone());
        }
        match copy_verified(&src, &dst) {
            Ok(bytes) => {
                report.bytes += bytes;
                report.copied.push(MigratedItem { rel: label, bytes });
            }
            Err(e) => report.failed.push(FailedItem {
                rel: label,
                error: format!("{e:#}"),
            }),
        }
    }
}

/// Migrate per-user config (and optionally caches) into a portable `Data\`.
pub fn migrate_into(
    legacy_config: &Path,
    legacy_cache: &Path,
    data_dir: &Path,
    include_caches: bool,
) -> Result<MigrationReport> {
    fs::create_dir_all(data_dir).with_context(|| format!("create {}", data_dir.display()))?;
    let mut report = MigrationReport {
        target: data_dir.to_string_lossy().into_owned(),
        ..Default::default()
    };
    for src in [legacy_config, legacy_cache] {
        if src.is_dir() {
            let s = src.to_string_lossy().into_owned();
            if !report.sources.contains(&s) {
                report.sources.push(s);
            }
        }
    }
    let prior = load_migration_state(data_dir);
    let policy = if prior.completed {
        ExistingPolicy::Keep
    } else {
        ExistingPolicy::BackupAndReplace
    };
    let backup_root = data_dir.join(PRE_MIGRATION_DIR);
    // Roaming config: everything except the caches (they are LOCALAPPDATA's).
    migrate_tree(
        legacy_config,
        data_dir,
        "config",
        &CACHE_DIRS,
        policy,
        &backup_root,
        &mut report,
    );
    // Local caches: only the known cache folders, and only when asked.
    if legacy_cache.is_dir() && legacy_cache != legacy_config {
        for cache in CACHE_DIRS {
            let src = legacy_cache.join(cache);
            if !src.is_dir() {
                continue;
            }
            if include_caches {
                migrate_tree(
                    &src,
                    &data_dir.join(cache),
                    &format!("cache\\{cache}"),
                    &[],
                    policy,
                    &backup_root,
                    &mut report,
                );
            } else {
                report.skipped.push(SkippedItem {
                    rel: format!("cache\\{cache}"),
                    reason: "cache-excluded".into(),
                });
            }
        }
    }
    report.completed = report.failed.is_empty();
    let mut state = prior;
    state.offered = true;
    state.completed = state.completed || report.completed;
    state.last_run = Some(chrono::Local::now().to_rfc3339());
    save_migration_state(data_dir, &state)?;
    Ok(report)
}

/// What the Settings page and the first-run offer need.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LayoutInfo {
    pub mode: DataMode,
    pub reason: &'static str,
    pub config_dir: String,
    pub cache_dir: String,
    pub exe_dir: String,
    pub legacy_config_dir: String,
    pub legacy_cache_dir: String,
    pub legacy_exists: bool,
    pub migration: MigrationState,
    /// Portable, per-user data exists, and the user has neither migrated nor dismissed.
    pub offer_migration: bool,
}

fn has_entries(dir: &Path) -> bool {
    fs::read_dir(dir)
        .map(|mut rd| rd.next().is_some())
        .unwrap_or(false)
}

pub fn layout_info_for(
    layout: &DataLayout,
    legacy_config: &Path,
    legacy_cache: &Path,
) -> LayoutInfo {
    let legacy_exists = layout.mode == DataMode::Portable
        && (has_entries(legacy_config) || has_entries(legacy_cache));
    let migration = if layout.mode == DataMode::Portable {
        load_migration_state(&layout.config_dir)
    } else {
        MigrationState::default()
    };
    LayoutInfo {
        mode: layout.mode,
        reason: layout.reason,
        config_dir: layout.config_dir.to_string_lossy().into_owned(),
        cache_dir: layout.cache_dir.to_string_lossy().into_owned(),
        exe_dir: layout.exe_dir.to_string_lossy().into_owned(),
        legacy_config_dir: legacy_config.to_string_lossy().into_owned(),
        legacy_cache_dir: legacy_cache.to_string_lossy().into_owned(),
        legacy_exists,
        offer_migration: legacy_exists && !migration.completed && !migration.dismissed,
        migration,
    }
}

pub fn layout_info() -> LayoutInfo {
    let (lc, lk) = legacy_per_user_dirs();
    layout_info_for(&layout(), &lc, &lk)
}

/// `data.migrate`: only meaningful in portable mode.
pub fn migrate(include_caches: bool) -> Result<MigrationReport> {
    let l = layout();
    if l.mode != DataMode::Portable {
        anyhow::bail!("Data migration is only available in portable mode");
    }
    let (lc, lk) = legacy_per_user_dirs();
    migrate_into(&lc, &lk, &l.config_dir, include_caches)
}

/// `data.dismissMigration`: never offer again (Settings can still run it).
pub fn dismiss_migration() -> Result<()> {
    let l = layout();
    if l.mode != DataMode::Portable {
        return Ok(());
    }
    let mut state = load_migration_state(&l.config_dir);
    state.offered = true;
    state.dismissed = true;
    save_migration_state(&l.config_dir, &state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!(
            "owl-data-paths-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn env_of(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let m: HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| ((*k).to_string(), (*v).to_string()))
            .collect();
        move |k: &str| m.get(k).cloned()
    }

    #[test]
    fn layout_rules_are_explicit_and_setup_keeps_per_user_folders() {
        let base = [
            ("APPDATA", r"C:\U\Roaming"),
            ("LOCALAPPDATA", r"C:\U\Local"),
        ];
        // Plain folder: per-user, whatever its path looks like.
        let plain = tmp("plain");
        let l = resolve_layout_in(&plain, &env_of(&base));
        assert_eq!(l.mode, DataMode::PerUser);
        assert_eq!(l.reason, "default");
        assert_eq!(l.config_dir, PathBuf::from(r"C:\U\Roaming\OwlCommander"));
        assert_eq!(l.cache_dir, PathBuf::from(r"C:\U\Local\OwlCommander"));

        // Marker → portable, everything under Data\.
        let marked = tmp("marker");
        fs::write(marked.join(PORTABLE_MARKER), "").unwrap();
        let l = resolve_layout_in(&marked, &env_of(&base));
        assert_eq!((l.mode, l.reason), (DataMode::Portable, "marker"));
        assert_eq!(l.config_dir, marked.join("Data"));
        assert_eq!(l.cache_dir, marked.join("Data"));

        // A v0.1-era Data\ folder alone (no marker) stays per-user and is
        // never written to.
        let data = tmp("datadir");
        fs::create_dir_all(data.join("Data")).unwrap();
        fs::write(data.join("Data").join("app-settings.json"), "{}").unwrap();
        let l = resolve_layout_in(&data, &env_of(&base));
        assert_eq!((l.mode, l.reason), (DataMode::PerUser, "default"));

        // Env switch on/off.
        let mut on = base.to_vec();
        on.push(("OWL_PORTABLE", "1"));
        assert_eq!(resolve_layout_in(&plain, &env_of(&on)).reason, "env-on");
        let mut off = base.to_vec();
        off.push(("OWL_PORTABLE", "0"));
        assert_eq!(
            resolve_layout_in(&marked, &env_of(&off)).mode,
            DataMode::PerUser
        );

        // Setup edition: per-user even with a marker, Data\ or OWL_PORTABLE=1.
        let setup = tmp("setup");
        fs::write(setup.join("unins000.exe"), "").unwrap();
        fs::write(setup.join(PORTABLE_MARKER), "").unwrap();
        fs::create_dir_all(setup.join("Data")).unwrap();
        let l = resolve_layout_in(&setup, &env_of(&on));
        assert_eq!((l.mode, l.reason), (DataMode::PerUser, "setup"));

        for d in [plain, marked, data, setup] {
            let _ = fs::remove_dir_all(d);
        }
    }

    fn seed_legacy(root: &Path) -> (PathBuf, PathBuf) {
        let cfg = root.join("Roaming").join("OwlCommander");
        let cache = root.join("Local").join("OwlCommander");
        fs::create_dir_all(cfg.join("yazi")).unwrap();
        fs::write(cfg.join("app-settings.json"), r#"{"theme":"night"}"#).unwrap();
        fs::write(cfg.join("session.json"), r#"{"tabs":[]}"#).unwrap();
        fs::write(cfg.join("yazi").join("yazi.toml"), "[mgr]\n").unwrap();
        fs::create_dir_all(cache.join("search-index-v1")).unwrap();
        fs::write(cache.join("search-index-v1").join("c.idx"), vec![7u8; 4096]).unwrap();
        fs::create_dir_all(cache.join("icon-cache-v2")).unwrap();
        fs::write(cache.join("icon-cache-v2").join("a.png"), [1u8, 2, 3]).unwrap();
        (cfg, cache)
    }

    #[test]
    fn migration_copies_verifies_reports_and_leaves_originals() {
        let root = tmp("migrate");
        let (cfg, cache) = seed_legacy(&root);
        let data = root.join("App").join("Data");
        let report = migrate_into(&cfg, &cache, &data, true).unwrap();
        assert!(report.completed, "{report:?}");
        assert!(report.failed.is_empty());
        let rels: Vec<_> = report.copied.iter().map(|c| c.rel.as_str()).collect();
        assert!(rels.contains(&r"config\app-settings.json"));
        assert!(rels.contains(&r"config\yazi\yazi.toml"));
        assert!(rels.contains(&r"cache\search-index-v1\c.idx"));
        assert!(rels.contains(&r"cache\icon-cache-v2\a.png"));
        assert_eq!(
            fs::read_to_string(data.join("app-settings.json")).unwrap(),
            r#"{"theme":"night"}"#
        );
        assert_eq!(
            fs::read(data.join("search-index-v1").join("c.idx"))
                .unwrap()
                .len(),
            4096
        );
        // Originals untouched; sources reported for manual removal.
        assert!(cfg.join("app-settings.json").is_file());
        assert!(cache.join("icon-cache-v2").join("a.png").is_file());
        assert_eq!(report.sources.len(), 2);
        let state = load_migration_state(&data);
        assert!(state.offered && state.completed && !state.dismissed);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn rerun_is_idempotent_and_never_overwrites_portable_data() {
        let root = tmp("rerun");
        let (cfg, cache) = seed_legacy(&root);
        let data = root.join("Data");
        migrate_into(&cfg, &cache, &data, false).unwrap();
        // The portable copy changes; the per-user original changes too.
        fs::write(data.join("app-settings.json"), r#"{"theme":"portable"}"#).unwrap();
        fs::write(
            cfg.join("app-settings.json"),
            r#"{"theme":"newer-per-user"}"#,
        )
        .unwrap();
        let again = migrate_into(&cfg, &cache, &data, false).unwrap();
        assert!(again.copied.is_empty(), "{again:?}");
        assert!(again.completed);
        assert!(
            again
                .skipped
                .iter()
                .any(|s| s.rel == r"config\app-settings.json" && s.reason == "exists")
        );
        assert!(
            again
                .skipped
                .iter()
                .any(|s| s.rel == r"cache\search-index-v1" && s.reason == "cache-excluded")
        );
        assert_eq!(
            fs::read_to_string(data.join("app-settings.json")).unwrap(),
            r#"{"theme":"portable"}"#
        );
        assert!(!data.join("search-index-v1").exists());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn first_migration_backs_up_and_replaces_defaults_saved_before_it() {
        let root = tmp("defaults");
        let (cfg, cache) = seed_legacy(&root);
        let data = root.join("Data");
        fs::create_dir_all(&data).unwrap();
        // What the app autosaved on its first portable start.
        fs::write(data.join("app-settings.json"), r#"{"theme":"default"}"#).unwrap();
        // Identical content is just skipped.
        fs::write(data.join("session.json"), r#"{"tabs":[]}"#).unwrap();
        let report = migrate_into(&cfg, &cache, &data, false).unwrap();
        assert!(report.completed, "{report:?}");
        assert_eq!(
            report.replaced,
            vec![r"config\app-settings.json".to_string()]
        );
        assert_eq!(
            fs::read_to_string(data.join("app-settings.json")).unwrap(),
            r#"{"theme":"night"}"#
        );
        assert_eq!(
            fs::read_to_string(
                data.join(PRE_MIGRATION_DIR)
                    .join("config")
                    .join("app-settings.json")
            )
            .unwrap(),
            r#"{"theme":"default"}"#
        );
        assert!(
            report
                .skipped
                .iter()
                .any(|s| s.rel == r"config\session.json" && s.reason == "exists")
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn partial_failure_is_reported_not_completed_and_retried_later() {
        let root = tmp("partial");
        let (cfg, cache) = seed_legacy(&root);
        // A file named "yazi" where the yazi\ folder must go blocks one copy.
        let data2 = root.join("Data2");
        fs::create_dir_all(&data2).unwrap();
        fs::write(data2.join("yazi"), "not a folder").unwrap();
        let report = migrate_into(&cfg, &cache, &data2, false).unwrap();
        assert!(!report.completed);
        assert_eq!(report.failed.len(), 1, "{report:?}");
        assert_eq!(report.failed[0].rel, r"config\yazi\yazi.toml");
        assert!(
            report
                .copied
                .iter()
                .any(|c| c.rel == r"config\app-settings.json")
        );
        let state = load_migration_state(&data2);
        assert!(state.offered && !state.completed);

        // Fix the obstacle and re-run: only the missing file is copied.
        fs::remove_file(data2.join("yazi")).unwrap();
        let retry = migrate_into(&cfg, &cache, &data2, false).unwrap();
        assert!(retry.completed, "{retry:?}");
        assert_eq!(retry.copied.len(), 1);
        assert_eq!(retry.copied[0].rel, r"config\yazi\yazi.toml");
        assert!(load_migration_state(&data2).completed);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn offer_requires_portable_mode_legacy_data_and_no_decision_yet() {
        let root = tmp("offer");
        let (cfg, cache) = seed_legacy(&root);
        let exe = root.join("App");
        fs::create_dir_all(&exe).unwrap();
        fs::write(exe.join(PORTABLE_MARKER), "").unwrap();
        let portable = resolve_layout_in(&exe, &env_of(&[]));
        let info = layout_info_for(&portable, &cfg, &cache);
        assert!(info.legacy_exists && info.offer_migration);

        dismiss_state(&portable.config_dir);
        assert!(!layout_info_for(&portable, &cfg, &cache).offer_migration);

        let per_user = DataLayout {
            mode: DataMode::PerUser,
            config_dir: cfg.clone(),
            cache_dir: cache.clone(),
            exe_dir: exe.clone(),
            reason: "default",
        };
        assert!(!layout_info_for(&per_user, &cfg, &cache).offer_migration);
        let empty = root.join("nothing");
        assert!(!layout_info_for(&portable_fresh(&root), &empty, &empty).legacy_exists);
        let _ = fs::remove_dir_all(root);
    }

    fn dismiss_state(data: &Path) {
        let mut s = load_migration_state(data);
        s.offered = true;
        s.dismissed = true;
        save_migration_state(data, &s).unwrap();
    }

    fn portable_fresh(root: &Path) -> DataLayout {
        let exe = root.join("Fresh");
        fs::create_dir_all(&exe).unwrap();
        fs::write(exe.join(PORTABLE_MARKER), "").unwrap();
        resolve_layout_in(&exe, &env_of(&[]))
    }
}
