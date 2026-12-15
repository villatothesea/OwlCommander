//! Windows `ShellNew` template discovery and minimal valid OOXML file creation.
//!
//! Handles:
//! - Standard `HKCR\.<ext>\ShellNew` and `HKCR\.<ext>\<ProgId>\ShellNew` keys.
//! - Office Click-to-Run (C2R) virtualized `VFS\Windows\SHELLNEW` paths.
//! - WPS Office / LibreOffice / third-party ProgId hijacking (`UserChoice`,
//!   default ProgId, `OpenWithProgids`, and sibling `<subkey>\ShellNew` keys).
//! - Guaranteed minimal valid OOXML ZIP fallbacks for `.docx`, `.xlsx`, `.pptx`
//!   (plus `.rtf` and `.zip`) so creating an Office document NEVER produces a
//!   corrupt 0-byte file even when `ShellNew` is missing or broken.
#![allow(unsafe_code)]

use std::collections::HashSet;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

use anyhow::{Context as _, Result, bail};
use flate2::Compression;
use flate2::write::DeflateEncoder;
use serde::{Deserialize, Serialize};
use windows::Win32::System::Registry::{
    HKEY, HKEY_CLASSES_ROOT, HKEY_CURRENT_USER, KEY_ENUMERATE_SUB_KEYS, KEY_QUERY_VALUE, KEY_READ,
    REG_BINARY, REG_EXPAND_SZ, REG_MULTI_SZ, REG_SZ, REG_VALUE_TYPE, RegCloseKey, RegEnumKeyExW,
    RegEnumValueW, RegOpenKeyExW, RegQueryValueExW,
};
use windows::core::{PCWSTR, PWSTR};

use crate::fs_provider::local_path_string;

#[link(name = "shlwapi")]
unsafe extern "system" {
    fn SHLoadIndirectString(
        psz_source: *const u16,
        psz_out_buf: *mut u16,
        cch_out_buf: u32,
        ppv_reserved: *mut std::ffi::c_void,
    ) -> i32;
}

#[link(name = "kernel32")]
unsafe extern "system" {
    fn ExpandEnvironmentStringsW(lp_src: *const u16, lp_dst: *mut u16, n_size: u32) -> u32;
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NewTemplateDto {
    pub id: String,
    pub ext: String,
    pub label: String,
    pub default_name: String,
    pub source: String,
    pub icon_uri: Option<String>,
    pub category: String,
}

#[derive(Clone, Debug)]
pub struct CreatedTemplateFile {
    pub path: PathBuf,
    pub name: String,
    pub source: String,
}

#[derive(Clone, Debug)]
enum TemplatePayload {
    File(PathBuf),
    Bytes(Vec<u8>, &'static str),
    Empty(&'static str),
}

struct BuiltinSpec {
    ext: &'static str,
    fallback_label: &'static str,
    category: &'static str,
}

const BUILTIN_SPECS: &[BuiltinSpec] = &[
    BuiltinSpec {
        ext: ".docx",
        fallback_label: "Microsoft Word Document",
        category: "office",
    },
    BuiltinSpec {
        ext: ".xlsx",
        fallback_label: "Microsoft Excel Worksheet",
        category: "office",
    },
    BuiltinSpec {
        ext: ".pptx",
        fallback_label: "Microsoft PowerPoint Presentation",
        category: "office",
    },
    BuiltinSpec {
        ext: ".txt",
        fallback_label: "Text Document",
        category: "document",
    },
    BuiltinSpec {
        ext: ".md",
        fallback_label: "Markdown Document",
        category: "document",
    },
    BuiltinSpec {
        ext: ".rtf",
        fallback_label: "Rich Text Document",
        category: "document",
    },
    BuiltinSpec {
        ext: ".zip",
        fallback_label: "Compressed (zipped) Folder",
        category: "archive",
    },
];

const IGNORED_SHELLNEW_EXTS: &[&str] = &[
    ".lnk",
    ".library-ms",
    ".contact",
    ".jnt",
    ".search-ms",
    ".url",
    ".website",
    ".briefcase",
];

fn wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn expand_env(s: &str) -> String {
    if !s.contains('%') {
        return s.to_string();
    }
    let src = wide_null(s);
    let mut buf = vec![0u16; 4096];
    let n = unsafe { ExpandEnvironmentStringsW(src.as_ptr(), buf.as_mut_ptr(), buf.len() as u32) };
    if n == 0 || (n as usize) > buf.len() {
        return s.to_string();
    }
    String::from_utf16_lossy(&buf[..(n as usize).saturating_sub(1)])
}

fn resolve_indirect_string(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if !trimmed.starts_with('@') {
        return Some(trimmed.to_string());
    }
    let src = wide_null(trimmed);
    let mut out = vec![0u16; 512];
    let hr = unsafe {
        SHLoadIndirectString(
            src.as_ptr(),
            out.as_mut_ptr(),
            out.len() as u32,
            std::ptr::null_mut(),
        )
    };
    if hr < 0 {
        return None;
    }
    let len = out.iter().position(|&c| c == 0).unwrap_or(out.len());
    let s = String::from_utf16_lossy(&out[..len]).trim().to_string();
    if s.is_empty() { None } else { Some(s) }
}

struct RegKeyGuard(HKEY);

impl Drop for RegKeyGuard {
    fn drop(&mut self) {
        unsafe {
            let _ = RegCloseKey(self.0);
        }
    }
}

fn reg_open(root: HKEY, subkey: &str) -> Option<RegKeyGuard> {
    let w = wide_null(subkey);
    let mut out = HKEY::default();
    let res = unsafe {
        RegOpenKeyExW(
            root,
            PCWSTR(w.as_ptr()),
            Some(0),
            KEY_READ | KEY_QUERY_VALUE | KEY_ENUMERATE_SUB_KEYS,
            &mut out,
        )
    };
    if res.is_ok() {
        Some(RegKeyGuard(out))
    } else {
        None
    }
}

fn reg_query_raw(key: HKEY, value_name: Option<&str>) -> Option<(REG_VALUE_TYPE, Vec<u8>)> {
    let name_w = value_name.map(wide_null);
    let name_ptr = name_w
        .as_ref()
        .map(|w| PCWSTR(w.as_ptr()))
        .unwrap_or(PCWSTR::null());
    let mut kind = REG_VALUE_TYPE::default();
    let mut size = 0u32;
    let st =
        unsafe { RegQueryValueExW(key, name_ptr, None, Some(&mut kind), None, Some(&mut size)) };
    if st.is_err() || size > 4 * 1024 * 1024 {
        return None;
    }
    let mut buf = vec![0u8; size as usize];
    let st2 = unsafe {
        RegQueryValueExW(
            key,
            name_ptr,
            None,
            Some(&mut kind),
            Some(buf.as_mut_ptr()),
            Some(&mut size),
        )
    };
    if st2.is_err() {
        return None;
    }
    buf.truncate(size as usize);
    Some((kind, buf))
}

fn decode_utf16_le_z(bytes: &[u8]) -> String {
    let units: Vec<u16> = bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|&c| u16::from_le_bytes(c))
        .take_while(|&u| u != 0)
        .collect();
    String::from_utf16_lossy(&units)
}

fn reg_query_string(key: HKEY, value_name: Option<&str>) -> Option<String> {
    let (kind, bytes) = reg_query_raw(key, value_name)?;
    if kind == REG_SZ || kind == REG_EXPAND_SZ {
        let s = decode_utf16_le_z(&bytes);
        if kind == REG_EXPAND_SZ {
            Some(expand_env(&s))
        } else {
            Some(s)
        }
    } else {
        None
    }
}

fn reg_query_multi_sz(key: HKEY, value_name: &str) -> Vec<String> {
    let Some((kind, bytes)) = reg_query_raw(key, Some(value_name)) else {
        return Vec::new();
    };
    if kind != REG_MULTI_SZ {
        return Vec::new();
    }
    let units: Vec<u16> = bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|&c| u16::from_le_bytes(c))
        .collect();
    units
        .split(|&u| u == 0)
        .filter(|slice| !slice.is_empty())
        .map(String::from_utf16_lossy)
        .collect()
}

fn reg_enum_subkeys(key: HKEY) -> Vec<String> {
    let mut out = Vec::new();
    let mut buf = vec![0u16; 260];
    for idx in 0..256u32 {
        let mut len = buf.len() as u32;
        let st = unsafe {
            RegEnumKeyExW(
                key,
                idx,
                Some(PWSTR(buf.as_mut_ptr())),
                &mut len,
                None,
                None,
                None,
                None,
            )
        };
        if st.is_err() {
            break;
        }
        out.push(String::from_utf16_lossy(&buf[..len as usize]));
    }
    out
}

fn reg_enum_value_names(key: HKEY) -> Vec<String> {
    let mut out = Vec::new();
    let mut buf = vec![0u16; 260];
    for idx in 0..128u32 {
        let mut len = buf.len() as u32;
        let st = unsafe {
            RegEnumValueW(
                key,
                idx,
                Some(PWSTR(buf.as_mut_ptr())),
                &mut len,
                None,
                None,
                None,
                None,
            )
        };
        if st.is_err() {
            break;
        }
        let name = String::from_utf16_lossy(&buf[..len as usize]);
        if !name.is_empty() {
            out.push(name);
        }
    }
    out
}

/// Normalize an extension like `"docx"` or `".DOCX"` to `".docx"`.
pub fn normalize_ext(raw: &str) -> Result<String> {
    let trimmed = raw.trim().trim_start_matches('*');
    if trimmed.is_empty() {
        bail!("Template extension cannot be empty");
    }
    let dotted = if trimmed.starts_with('.') {
        trimmed.to_ascii_lowercase()
    } else {
        format!(".{}", trimmed.to_ascii_lowercase())
    };
    if dotted.len() < 2
        || dotted.len() > 24
        || dotted[1..]
            .chars()
            .any(|c| !c.is_ascii_alphanumeric() && c != '_' && c != '-')
    {
        bail!("Invalid template extension: {raw}");
    }
    Ok(dotted)
}

fn is_ooxml_ext(ext: &str) -> bool {
    matches!(ext, ".docx" | ".xlsx" | ".pptx")
}

fn looks_like_zip_bytes(bytes: &[u8]) -> bool {
    bytes.len() >= 4 && &bytes[..4] == b"PK\x03\x04"
}

fn looks_like_valid_template_file(path: &Path, ext: &str) -> bool {
    let Ok(meta) = fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    if is_ooxml_ext(ext) {
        if meta.len() < 64 {
            return false;
        }
        let Ok(mut f) = fs::File::open(path) else {
            return false;
        };
        let mut magic = [0u8; 4];
        use std::io::Read as _;
        return f.read_exact(&mut magic).is_ok() && &magic == b"PK\x03\x04";
    }
    true
}

/// Resolve a `ShellNew\FileName` value across Windows Templates, SystemRoot\ShellNew,
/// Office Click-to-Run VFS (`VFS\Windows\SHELLNEW`), and WPS template folders.
pub fn resolve_shellnew_filename(raw_file_name: &str, ext: &str) -> Option<PathBuf> {
    let expanded = expand_env(raw_file_name.trim().trim_matches('"'));
    if expanded.is_empty() {
        return None;
    }
    let direct = PathBuf::from(&expanded);
    if direct.is_absolute() && looks_like_valid_template_file(&direct, ext) {
        return Some(direct);
    }
    let leaf = direct
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| expanded.clone());

    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Ok(sysroot) = std::env::var("SystemRoot") {
        dirs.push(PathBuf::from(&sysroot).join("ShellNew"));
    }
    if let Ok(progdata) = std::env::var("ProgramData") {
        dirs.push(
            PathBuf::from(&progdata)
                .join("Microsoft")
                .join("Windows")
                .join("Templates"),
        );
    }
    if let Ok(appdata) = std::env::var("APPDATA") {
        dirs.push(
            PathBuf::from(&appdata)
                .join("Microsoft")
                .join("Windows")
                .join("Templates"),
        );
    }
    for env_key in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Ok(pf) = std::env::var(env_key) {
            let root = PathBuf::from(&pf);
            // Office Click-to-Run (C2R) virtualized ShellNew directory
            dirs.push(
                root.join("Microsoft Office")
                    .join("root")
                    .join("VFS")
                    .join("Windows")
                    .join("SHELLNEW"),
            );
            dirs.push(root.join("Microsoft Office").join("Office16"));
            dirs.push(root.join("Microsoft Office").join("Office15"));
        }
    }
    for candidate_dir in dirs {
        let p = candidate_dir.join(&leaf);
        if looks_like_valid_template_file(&p, ext) {
            return Some(p);
        }
    }
    // WPS Office stores templates under versioned subdirectories in %LOCALAPPDATA%\Kingsoft\WPS Office.
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        let wps_root = PathBuf::from(local).join("Kingsoft").join("WPS Office");
        if let Ok(versions) = fs::read_dir(&wps_root) {
            for v in versions.flatten().take(6) {
                let office6 = v.path().join("office6");
                for sub in [
                    "mui\\default\\templates",
                    "mui\\zh_CN\\templates",
                    "mui\\en_US\\templates",
                ] {
                    let p = office6.join(sub).join(&leaf);
                    if looks_like_valid_template_file(&p, ext) {
                        return Some(p);
                    }
                }
            }
        }
    }
    None
}

struct DiscoveredShellNew {
    payload: TemplatePayload,
    label: Option<String>,
}

fn inspect_shellnew_key(key: HKEY, ext: &str) -> Option<DiscoveredShellNew> {
    let label = reg_query_string(key, Some("ItemName")).and_then(|s| resolve_indirect_string(&s));

    if let Some(file_name) = reg_query_string(key, Some("FileName"))
        && let Some(resolved) = resolve_shellnew_filename(&file_name, ext)
    {
        return Some(DiscoveredShellNew {
            payload: TemplatePayload::File(resolved),
            label,
        });
    }

    if let Some((kind, raw)) = reg_query_raw(key, Some("Data")) {
        let data = if kind == REG_BINARY {
            raw
        } else if kind == REG_SZ || kind == REG_EXPAND_SZ {
            decode_utf16_le_z(&raw).into_bytes()
        } else {
            Vec::new()
        };
        if !data.is_empty() && (!is_ooxml_ext(ext) || looks_like_zip_bytes(&data)) {
            return Some(DiscoveredShellNew {
                payload: TemplatePayload::Bytes(data, "shellnew-data"),
                label,
            });
        }
    }

    // NullFile is valid for plain text/non-OOXML extensions, NEVER for .docx/.xlsx/.pptx.
    if !is_ooxml_ext(ext) && reg_query_raw(key, Some("NullFile")).is_some() {
        return Some(DiscoveredShellNew {
            payload: TemplatePayload::Empty("shellnew-null"),
            label,
        });
    }

    None
}

fn read_progid_label(prog_id: &str) -> Option<String> {
    let key = reg_open(HKEY_CLASSES_ROOT, prog_id)?;
    if let Some(ftn) = reg_query_string(key.0, Some("FriendlyTypeName"))
        && let Some(resolved) = resolve_indirect_string(&ftn)
    {
        return Some(resolved);
    }
    reg_query_string(key.0, None)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn discover_shellnew_for_ext(ext: &str) -> (Option<DiscoveredShellNew>, Option<String>) {
    let mut candidate_progids: Vec<String> = Vec::new();
    let mut seen_progids: HashSet<String> = HashSet::new();
    let mut push_progid = |p: String| {
        let t = p.trim().to_string();
        if !t.is_empty() && seen_progids.insert(t.to_ascii_lowercase()) {
            candidate_progids.push(t);
        }
    };

    // 1. UserChoice ProgId (takes precedence when WPS / Office / LibreOffice is default).
    let uc_path = format!(
        "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\{ext}\\UserChoice"
    );
    if let Some(uc_key) = reg_open(HKEY_CURRENT_USER, &uc_path)
        && let Some(pid) = reg_query_string(uc_key.0, Some("ProgId"))
    {
        push_progid(pid);
    }

    // 2. Default ProgId under HKCR\.ext + OpenWithProgids + direct subkeys.
    let mut direct_subkeys = Vec::new();
    if let Some(ext_key) = reg_open(HKEY_CLASSES_ROOT, ext) {
        if let Some(def_pid) = reg_query_string(ext_key.0, None) {
            push_progid(def_pid);
        }
        if let Some(owp) = reg_open(ext_key.0, "OpenWithProgids") {
            for name in reg_enum_value_names(owp.0) {
                push_progid(name);
            }
        }
        direct_subkeys = reg_enum_subkeys(ext_key.0);
    }

    let friendly_label = candidate_progids
        .iter()
        .find_map(|pid| read_progid_label(pid));

    // Probe order:
    // (a) HKCR\<ext>\<ProgId>\ShellNew for UserChoice & default ProgIds
    for pid in &candidate_progids {
        let sub = format!("{ext}\\{pid}\\ShellNew");
        if let Some(k) = reg_open(HKEY_CLASSES_ROOT, &sub)
            && let Some(mut found) = inspect_shellnew_key(k.0, ext)
        {
            if found.label.is_none() {
                found.label = read_progid_label(pid).or_else(|| friendly_label.clone());
            }
            return (Some(found), friendly_label);
        }
    }

    // (b) Direct HKCR\<ext>\ShellNew
    let direct_sub = format!("{ext}\\ShellNew");
    if let Some(k) = reg_open(HKEY_CLASSES_ROOT, &direct_sub)
        && let Some(mut found) = inspect_shellnew_key(k.0, ext)
    {
        if found.label.is_none() {
            found.label = friendly_label.clone();
        }
        return (Some(found), friendly_label);
    }

    // (c) Any sibling subkey under HKCR\<ext>\<AnyProgId>\ShellNew (handles ProgId hijacking
    //     where e.g. Word.Document.12\ShellNew exists while default ProgId was replaced by WPS)
    for sub in direct_subkeys {
        if sub.eq_ignore_ascii_case("ShellNew")
            || sub.eq_ignore_ascii_case("OpenWithProgids")
            || sub.eq_ignore_ascii_case("OpenWithList")
            || sub.eq_ignore_ascii_case("PersistentHandler")
        {
            continue;
        }
        let path = format!("{ext}\\{sub}\\ShellNew");
        if let Some(k) = reg_open(HKEY_CLASSES_ROOT, &path)
            && let Some(mut found) = inspect_shellnew_key(k.0, ext)
        {
            if found.label.is_none() {
                found.label = read_progid_label(&sub).or_else(|| friendly_label.clone());
            }
            return (Some(found), friendly_label);
        }
    }

    (None, friendly_label)
}

fn builtin_fallback_payload(ext: &str) -> Option<TemplatePayload> {
    match ext {
        ".docx" => Some(TemplatePayload::Bytes(
            build_minimal_docx(),
            "ooxml-fallback",
        )),
        ".xlsx" => Some(TemplatePayload::Bytes(
            build_minimal_xlsx(),
            "ooxml-fallback",
        )),
        ".pptx" => Some(TemplatePayload::Bytes(
            build_minimal_pptx(),
            "ooxml-fallback",
        )),
        ".rtf" => Some(TemplatePayload::Bytes(build_minimal_rtf(), "builtin")),
        ".zip" => Some(TemplatePayload::Bytes(build_minimal_zip(), "builtin")),
        ".txt" | ".md" => Some(TemplatePayload::Empty("builtin")),
        _ => None,
    }
}

fn explorer_shellnew_classes() -> Vec<String> {
    let Some(key) = reg_open(
        HKEY_CURRENT_USER,
        "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Discardable\\PostSetup\\ShellNew",
    ) else {
        return Vec::new();
    };
    reg_query_multi_sz(key.0, "Classes")
        .into_iter()
        .filter_map(|raw| normalize_ext(&raw).ok())
        .filter(|ext| !IGNORED_SHELLNEW_EXTS.contains(&ext.as_str()))
        .collect()
}

fn resolve_template_for_ext(ext: &str) -> Option<(TemplatePayload, String, &'static str)> {
    let builtin = BUILTIN_SPECS.iter().find(|s| s.ext == ext);
    let (discovered, friendly_label) = discover_shellnew_for_ext(ext);

    if let Some(found) = discovered {
        let label = found
            .label
            .or(friendly_label)
            .or_else(|| builtin.map(|b| b.fallback_label.to_string()))
            .unwrap_or_else(|| {
                format!("{} File", ext.trim_start_matches('.').to_ascii_uppercase())
            });
        let category = builtin.map(|b| b.category).unwrap_or("other");
        return Some((found.payload, label, category));
    }

    let payload = builtin_fallback_payload(ext)?;
    let label = friendly_label
        .or_else(|| builtin.map(|b| b.fallback_label.to_string()))
        .unwrap_or_else(|| format!("{} File", ext.trim_start_matches('.').to_ascii_uppercase()));
    let category = builtin.map(|b| b.category).unwrap_or("other");
    Some((payload, label, category))
}

fn sanitize_label_for_filename(label: &str, ext: &str) -> String {
    let cleaned: String = label
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => ' ',
            c if (c as u32) < 0x20 => ' ',
            c => c,
        })
        .collect();
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let base = if collapsed.is_empty() {
        format!(
            "New {} File",
            ext.trim_start_matches('.').to_ascii_uppercase()
        )
    } else if collapsed.to_ascii_lowercase().starts_with("new ") {
        collapsed
    } else {
        format!("New {collapsed}")
    };
    format!("{base}{ext}")
}

/// Enumerate available "New" file templates: guaranteed Office/document/archive
/// templates (`.docx`, `.xlsx`, `.pptx`, `.txt`, `.md`, `.rtf`, `.zip`) plus any
/// additional Windows Explorer `ShellNew` templates installed on this PC.
pub fn list_new_templates() -> Vec<NewTemplateDto> {
    let mut ordered_exts: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    for spec in BUILTIN_SPECS {
        if seen.insert(spec.ext.to_string()) {
            ordered_exts.push(spec.ext.to_string());
        }
    }
    for ext in explorer_shellnew_classes() {
        if seen.insert(ext.clone()) {
            ordered_exts.push(ext);
        }
    }

    let mut out = Vec::new();
    for ext in ordered_exts {
        let Some((payload, label, category)) = resolve_template_for_ext(&ext) else {
            continue;
        };
        let source = match &payload {
            TemplatePayload::File(_) => "shellnew-file",
            TemplatePayload::Bytes(_, src) => src,
            TemplatePayload::Empty(src) => src,
        };
        let synthetic = format!("template{ext}");
        let icon_uri =
            crate::win_icon::get_icon_with_accent(&synthetic, false, 16).map(|(uri, _)| uri);
        out.push(NewTemplateDto {
            id: ext.trim_start_matches('.').to_string(),
            default_name: sanitize_label_for_filename(&label, &ext),
            ext,
            label,
            source: source.to_string(),
            icon_uri,
            category: category.to_string(),
        });
    }
    out
}

fn pick_unique_name(dir: &Path, stem: &str, ext: &str) -> String {
    let first = format!("{stem}{ext}");
    if !dir.join(&first).exists() {
        return first;
    }
    for n in 2..10_000 {
        let candidate = format!("{stem} ({n}){ext}");
        if !dir.join(&candidate).exists() {
            return candidate;
        }
    }
    format!(
        "{stem}-{}{ext}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0)
    )
}

fn sanitize_requested_name(raw: &str, ext: &str) -> Result<(String, String)> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed == "."
        || trimmed == ".."
        || trimmed.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
        || trimmed.chars().any(|c| (c as u32) < 0x20)
    {
        bail!("Invalid file name: {raw}");
    }
    if trimmed.to_ascii_lowercase().ends_with(ext) {
        let stem = trimmed[..trimmed.len() - ext.len()].trim_end();
        if stem.is_empty() {
            bail!("Invalid file name: {raw}");
        }
        Ok((stem.to_string(), ext.to_string()))
    } else {
        Ok((trimmed.to_string(), ext.to_string()))
    }
}

/// Create a new file from a `ShellNew` or minimal valid OOXML template in `dir`.
pub fn create_from_template(
    dir: &Path,
    raw_ext: &str,
    requested_name: Option<&str>,
) -> Result<CreatedTemplateFile> {
    if !dir.is_dir() {
        bail!("Target directory does not exist: {}", dir.display());
    }
    let ext = normalize_ext(raw_ext)?;
    let (payload, label, _) = resolve_template_for_ext(&ext).unwrap_or_else(|| {
        (
            TemplatePayload::Empty("builtin"),
            format!("{} File", ext.trim_start_matches('.').to_ascii_uppercase()),
            "other",
        )
    });

    let (stem, final_ext) = match requested_name.map(str::trim).filter(|s| !s.is_empty()) {
        Some(req) => sanitize_requested_name(req, &ext)?,
        None => {
            let def = sanitize_label_for_filename(&label, &ext);
            let s = def[..def.len() - ext.len()].to_string();
            (s, ext.clone())
        }
    };

    let bytes_and_source: (Vec<u8>, &'static str) = match payload {
        TemplatePayload::File(src_path) => match fs::read(&src_path) {
            Ok(data) if !is_ooxml_ext(&ext) || looks_like_zip_bytes(&data) => {
                (data, "shellnew-file")
            }
            _ => match builtin_fallback_payload(&ext) {
                Some(TemplatePayload::Bytes(b, s)) => (b, s),
                _ => (Vec::new(), "builtin"),
            },
        },
        TemplatePayload::Bytes(b, s) => (b, s),
        TemplatePayload::Empty(s) => (Vec::new(), s),
    };

    let (bytes, source) = bytes_and_source;
    // Atomic collision-free create_new loop so we never clobber an existing file.
    for _ in 0..32 {
        let candidate_name = pick_unique_name(dir, &stem, &final_ext);
        let target = dir.join(&candidate_name);
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
        {
            Ok(mut file) => {
                file.write_all(&bytes)
                    .with_context(|| format!("Write template to {}", target.display()))?;
                file.flush()?;
                return Ok(CreatedTemplateFile {
                    path: target,
                    name: candidate_name,
                    source: source.to_string(),
                });
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => {
                return Err(e).with_context(|| {
                    format!("Create template file {}", local_path_string(&target))
                });
            }
        }
    }
    bail!("Could not allocate a unique filename in {}", dir.display())
}

// ---------------------------------------------------------------------------
// Minimal valid OOXML / RTF / ZIP generators (pure Rust, zero external tools)
// ---------------------------------------------------------------------------

struct ZipEntryInput<'a> {
    name: &'a str,
    data: &'a [u8],
}

fn build_zip_bytes(entries: &[ZipEntryInput<'_>]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut central = Vec::new();

    for entry in entries {
        let name_bytes = entry.name.as_bytes();
        let crc = crc32fast::hash(entry.data);
        let mut encoder = DeflateEncoder::new(Vec::new(), Compression::default());
        let _ = encoder.write_all(entry.data);
        let deflated = encoder.finish().unwrap_or_default();

        let (method, payload): (u16, &[u8]) = if deflated.len() < entry.data.len() {
            (8, &deflated)
        } else {
            (0, entry.data)
        };

        let local_offset = out.len() as u32;
        // Local file header
        out.extend_from_slice(b"PK\x03\x04");
        out.extend_from_slice(&20u16.to_le_bytes()); // version needed (2.0)
        out.extend_from_slice(&0u16.to_le_bytes()); // general purpose flags
        out.extend_from_slice(&method.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes()); // mod time
        out.extend_from_slice(&0x5421u16.to_le_bytes()); // mod date
        out.extend_from_slice(&crc.to_le_bytes());
        out.extend_from_slice(&(payload.len() as u32).to_le_bytes());
        out.extend_from_slice(&(entry.data.len() as u32).to_le_bytes());
        out.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes()); // extra len
        out.extend_from_slice(name_bytes);
        out.extend_from_slice(payload);

        // Central directory header
        central.extend_from_slice(b"PK\x01\x02");
        central.extend_from_slice(&20u16.to_le_bytes()); // version made by
        central.extend_from_slice(&20u16.to_le_bytes()); // version needed
        central.extend_from_slice(&0u16.to_le_bytes()); // flags
        central.extend_from_slice(&method.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes()); // mod time
        central.extend_from_slice(&0x5421u16.to_le_bytes()); // mod date
        central.extend_from_slice(&crc.to_le_bytes());
        central.extend_from_slice(&(payload.len() as u32).to_le_bytes());
        central.extend_from_slice(&(entry.data.len() as u32).to_le_bytes());
        central.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes()); // extra
        central.extend_from_slice(&0u16.to_le_bytes()); // comment
        central.extend_from_slice(&0u16.to_le_bytes()); // disk start
        central.extend_from_slice(&0u16.to_le_bytes()); // internal attrs
        central.extend_from_slice(&0u32.to_le_bytes()); // external attrs
        central.extend_from_slice(&local_offset.to_le_bytes());
        central.extend_from_slice(name_bytes);
    }

    let cd_offset = out.len() as u32;
    let cd_size = central.len() as u32;
    let count = entries.len() as u16;
    out.extend_from_slice(&central);

    // End of Central Directory (EOCD)
    out.extend_from_slice(b"PK\x05\x06");
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&cd_size.to_le_bytes());
    out.extend_from_slice(&cd_offset.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out
}

/// Minimal valid WordprocessingML (`.docx`) opened cleanly by Word, WPS, and LibreOffice.
pub fn build_minimal_docx() -> Vec<u8> {
    const CONTENT_TYPES: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>"#;

    const ROOT_RELS: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>"#;

    const DOC_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p/>
    <w:sectPr/>
  </w:body>
</w:document>"#;

    const DOC_RELS: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>"#;

    build_zip_bytes(&[
        ZipEntryInput {
            name: "[Content_Types].xml",
            data: CONTENT_TYPES.as_bytes(),
        },
        ZipEntryInput {
            name: "_rels/.rels",
            data: ROOT_RELS.as_bytes(),
        },
        ZipEntryInput {
            name: "word/document.xml",
            data: DOC_XML.as_bytes(),
        },
        ZipEntryInput {
            name: "word/_rels/document.xml.rels",
            data: DOC_RELS.as_bytes(),
        },
    ])
}

/// Minimal valid SpreadsheetML (`.xlsx`) with one empty `Sheet1` and valid stylesheet.
pub fn build_minimal_xlsx() -> Vec<u8> {
    const CONTENT_TYPES: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>"#;

    const ROOT_RELS: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>"#;

    const WORKBOOK_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Sheet1" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>"#;

    const WORKBOOK_RELS: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>"#;

    const SHEET1_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData/>
</worksheet>"#;

    const STYLES_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
  <fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>
</styleSheet>"#;

    build_zip_bytes(&[
        ZipEntryInput {
            name: "[Content_Types].xml",
            data: CONTENT_TYPES.as_bytes(),
        },
        ZipEntryInput {
            name: "_rels/.rels",
            data: ROOT_RELS.as_bytes(),
        },
        ZipEntryInput {
            name: "xl/workbook.xml",
            data: WORKBOOK_XML.as_bytes(),
        },
        ZipEntryInput {
            name: "xl/_rels/workbook.xml.rels",
            data: WORKBOOK_RELS.as_bytes(),
        },
        ZipEntryInput {
            name: "xl/worksheets/sheet1.xml",
            data: SHEET1_XML.as_bytes(),
        },
        ZipEntryInput {
            name: "xl/styles.xml",
            data: STYLES_XML.as_bytes(),
        },
    ])
}

/// Minimal valid PresentationML (`.pptx`) with one blank slide, layout, master, and theme.
pub fn build_minimal_pptx() -> Vec<u8> {
    const CONTENT_TYPES: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
</Types>"#;

    const ROOT_RELS: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>"#;

    const PRES_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>
  <p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst>
  <p:sldSz cx="12192000" cy="6858000"/>
  <p:notesSz cx="6858000" cy="9144000"/>
</p:presentation>"#;

    const PRES_RELS: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
</Relationships>"#;

    const SLIDE1_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
    </p:spTree>
  </p:cSld>
</p:sld>"#;

    const SLIDE1_RELS: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
</Relationships>"#;

    const LAYOUT1_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank">
  <p:cSld name="Blank">
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
    </p:spTree>
  </p:cSld>
</p:sldLayout>"#;

    const LAYOUT1_RELS: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>"#;

    const MASTER1_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
    </p:spTree>
  </p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
</p:sldMaster>"#;

    const MASTER1_RELS: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>
</Relationships>"#;

    const THEME1_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office Theme">
  <a:themeElements>
    <a:clrScheme name="Office">
      <a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1>
      <a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>
      <a:dk2><a:srgbClr val="44546A"/></a:dk2>
      <a:lt2><a:srgbClr val="E7E6E6"/></a:lt2>
      <a:accent1><a:srgbClr val="4472C4"/></a:accent1>
      <a:accent2><a:srgbClr val="ED7D31"/></a:accent2>
      <a:accent3><a:srgbClr val="A5A5A5"/></a:accent3>
      <a:accent4><a:srgbClr val="FFC000"/></a:accent4>
      <a:accent5><a:srgbClr val="5B9BD5"/></a:accent5>
      <a:accent6><a:srgbClr val="70AD47"/></a:accent6>
      <a:hlink><a:srgbClr val="0563C1"/></a:hlink>
      <a:folHlink><a:srgbClr val="954F72"/></a:folHlink>
    </a:clrScheme>
    <a:fontScheme name="Office">
      <a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>
      <a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont>
    </a:fontScheme>
    <a:fmtScheme name="Office">
      <a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>
      <a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>
      <a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>
      <a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst>
    </a:fmtScheme>
  </a:themeElements>
</a:theme>"#;

    build_zip_bytes(&[
        ZipEntryInput {
            name: "[Content_Types].xml",
            data: CONTENT_TYPES.as_bytes(),
        },
        ZipEntryInput {
            name: "_rels/.rels",
            data: ROOT_RELS.as_bytes(),
        },
        ZipEntryInput {
            name: "ppt/presentation.xml",
            data: PRES_XML.as_bytes(),
        },
        ZipEntryInput {
            name: "ppt/_rels/presentation.xml.rels",
            data: PRES_RELS.as_bytes(),
        },
        ZipEntryInput {
            name: "ppt/slides/slide1.xml",
            data: SLIDE1_XML.as_bytes(),
        },
        ZipEntryInput {
            name: "ppt/slides/_rels/slide1.xml.rels",
            data: SLIDE1_RELS.as_bytes(),
        },
        ZipEntryInput {
            name: "ppt/slideLayouts/slideLayout1.xml",
            data: LAYOUT1_XML.as_bytes(),
        },
        ZipEntryInput {
            name: "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
            data: LAYOUT1_RELS.as_bytes(),
        },
        ZipEntryInput {
            name: "ppt/slideMasters/slideMaster1.xml",
            data: MASTER1_XML.as_bytes(),
        },
        ZipEntryInput {
            name: "ppt/slideMasters/_rels/slideMaster1.xml.rels",
            data: MASTER1_RELS.as_bytes(),
        },
        ZipEntryInput {
            name: "ppt/theme/theme1.xml",
            data: THEME1_XML.as_bytes(),
        },
    ])
}

pub fn build_minimal_rtf() -> Vec<u8> {
    b"{\\rtf1\\ansi\\deff0}".to_vec()
}

pub fn build_minimal_zip() -> Vec<u8> {
    build_zip_bytes(&[])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn minimal_ooxml_generators_produce_valid_readable_zip_packages() {
        let dir = std::env::temp_dir().join(format!("owl-ooxml-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let cases: &[(&str, Vec<u8>, &str)] = &[
            ("test.docx", build_minimal_docx(), "word"),
            ("test.xlsx", build_minimal_xlsx(), "xl"),
            ("test.pptx", build_minimal_pptx(), "ppt"),
        ];
        for (name, bytes, expected_root_dir) in cases {
            assert!(looks_like_zip_bytes(bytes), "{name} must have ZIP magic");
            let file = dir.join(name);
            fs::write(&file, bytes).unwrap();
            let url = crate::archive::archive_url(&file, "");
            let listed = crate::archive::list_archive_dir(&url)
                .unwrap_or_else(|e| panic!("failed to list {name}: {e:#}"));
            let names: Vec<&str> = listed.entries.iter().map(|e| e.name.as_str()).collect();
            assert!(
                names.contains(&"[Content_Types].xml"),
                "{name} missing [Content_Types].xml: {names:?}"
            );
            assert!(names.contains(&"_rels"), "{name} missing _rels: {names:?}");
            assert!(
                names.contains(expected_root_dir),
                "{name} missing {expected_root_dir}: {names:?}"
            );
        }

        assert_eq!(build_minimal_zip().len(), 22);
        assert!(build_minimal_rtf().starts_with(b"{\\rtf1"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn list_new_templates_always_includes_office_and_document_entries() {
        let templates = list_new_templates();
        let exts: Vec<&str> = templates.iter().map(|t| t.ext.as_str()).collect();
        for required in [".docx", ".xlsx", ".pptx", ".txt", ".md", ".rtf", ".zip"] {
            assert!(exts.contains(&required), "missing {required} in {exts:?}");
        }
    }

    #[test]
    fn create_from_template_creates_valid_non_colliding_files_and_rejects_traversal() {
        let dir =
            std::env::temp_dir().join(format!("owl-create-template-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let first = create_from_template(&dir, ".docx", Some("Report")).expect("first docx");
        assert_eq!(first.name, "Report.docx");
        assert!(looks_like_zip_bytes(&fs::read(&first.path).unwrap()));

        let second = create_from_template(&dir, "docx", Some("Report.docx")).expect("second docx");
        assert_eq!(second.name, "Report (2).docx");
        assert!(looks_like_zip_bytes(&fs::read(&second.path).unwrap()));

        let xlsx = create_from_template(&dir, ".xlsx", None).expect("default xlsx");
        assert!(xlsx.name.ends_with(".xlsx"));
        assert!(looks_like_zip_bytes(&fs::read(&xlsx.path).unwrap()));

        let pptx = create_from_template(&dir, ".pptx", None).expect("default pptx");
        assert!(pptx.name.ends_with(".pptx"));
        assert!(looks_like_zip_bytes(&fs::read(&pptx.path).unwrap()));

        assert!(create_from_template(&dir, ".docx", Some("../escape.docx")).is_err());
        assert!(create_from_template(&dir, ".docx", Some("sub\\file.docx")).is_err());
        assert!(create_from_template(&dir, "", Some("a")).is_err());

        let _ = fs::remove_dir_all(&dir);
    }
}
