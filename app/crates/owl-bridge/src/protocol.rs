//! JSON-RPC NDJSON DTOs exchanged between `app-nsh` and `owl-bridge`.

use std::fmt;
use std::ops::Deref;

use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_json::Value;

/// Compact zero-heap string for short display labels (`<= 22` bytes inline, or `'static` borrow),
/// falling back to `String` only when dynamic and longer than 22 bytes.
/// Serializes and deserializes identically to a standard JSON string.
#[derive(Clone, Debug)]
pub enum CompactStr {
    Static(&'static str),
    Inline { buf: [u8; 22], len: u8 },
    Heap(String),
}

impl CompactStr {
    #[inline]
    pub const fn from_static(s: &'static str) -> Self {
        Self::Static(s)
    }

    #[inline]
    pub fn from_inline(bytes: &[u8]) -> Self {
        if bytes.len() <= 22 && std::str::from_utf8(bytes).is_ok() {
            let mut buf = [0u8; 22];
            buf[..bytes.len()].copy_from_slice(bytes);
            Self::Inline {
                buf,
                len: bytes.len() as u8,
            }
        } else {
            Self::Heap(String::from_utf8_lossy(bytes).into_owned())
        }
    }

    #[inline]
    pub fn as_str(&self) -> &str {
        match self {
            Self::Static(s) => s,
            Self::Inline { buf, len } => {
                std::str::from_utf8(&buf[..usize::from(*len)]).unwrap_or("")
            }
            Self::Heap(s) => s.as_str(),
        }
    }
}

impl Default for CompactStr {
    fn default() -> Self {
        Self::Static("")
    }
}

impl Deref for CompactStr {
    type Target = str;

    #[inline]
    fn deref(&self) -> &str {
        self.as_str()
    }
}

impl AsRef<str> for CompactStr {
    #[inline]
    fn as_ref(&self) -> &str {
        self.as_str()
    }
}

impl fmt::Display for CompactStr {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl PartialEq for CompactStr {
    fn eq(&self, other: &Self) -> bool {
        self.as_str() == other.as_str()
    }
}

impl Eq for CompactStr {}

impl PartialEq<&str> for CompactStr {
    fn eq(&self, other: &&str) -> bool {
        self.as_str() == *other
    }
}

impl PartialEq<str> for CompactStr {
    fn eq(&self, other: &str) -> bool {
        self.as_str() == other
    }
}

impl PartialEq<String> for CompactStr {
    fn eq(&self, other: &String) -> bool {
        self.as_str() == other.as_str()
    }
}

impl From<&'static str> for CompactStr {
    #[inline]
    fn from(s: &'static str) -> Self {
        Self::Static(s)
    }
}

impl From<String> for CompactStr {
    #[inline]
    fn from(s: String) -> Self {
        Self::Heap(s)
    }
}

impl Serialize for CompactStr {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for CompactStr {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let s = String::deserialize(deserializer)?;
        if s.len() <= 22 {
            Ok(Self::from_inline(s.as_bytes()))
        } else {
            Ok(Self::Heap(s))
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct RpcRequest {
    pub id: u64,
    pub method: String,
    #[serde(default)]
    pub params: Value,
}

#[derive(Debug, Serialize)]
pub struct RpcResponse {
    pub id: u64,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct RpcEvent {
    pub event: String,
    pub data: Value,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FsEntryDto {
    pub id: String,
    pub name: String,
    pub kind: String, // "folder" | "file"
    pub size_bytes: u64,
    pub size_label: String,
    pub modified: String,
    pub modified_order: i64,
    pub created: String,
    pub created_order: i64,
    pub ext: String,
    pub attributes: String,
    pub type_label: String,
    pub ext_category: String,
    pub tag: String,
    pub hidden: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub original_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deleted_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bin_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub permissions: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snippet: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dims: Option<String>,
    pub is_symlink: bool,
}

fn default_drive_type() -> String {
    "fixed".to_string()
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveDto {
    pub id: String,
    pub label: String,
    pub path: String,
    pub used_gb: u64,
    pub total_gb: u64,
    pub free_label: String,
    #[serde(default = "default_drive_type")]
    pub drive_type: String, // "fixed" | "removable" | "cdrom" | "remote" | "ramdisk"
    /// Physical media from the bus probe: "usb" | "hdd" | "ssd" | "sd" | "cd" (ADR 0075 §7).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub media: Option<String>,
    /// Belongs in the Removable block (incl. USB/SD-bus disks reported as fixed).
    #[serde(default)]
    pub removable: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaceDto {
    pub id: String,
    pub label: String,
    pub path: String,
    pub icon: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub badge: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListDirResult {
    pub path: String,
    pub provider: String,
    pub entries: Vec<FsEntryDto>,
    pub delete_capability: String, // "recycle" | "permanent" | "unsupported"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub delete_reason: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewResult {
    pub path: String,
    pub kind: String, // "text" | "image" | "archive" | "hex" | "folder" | "binary" | "error"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lines: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub full_text: Option<String>,
    pub truncated: bool,
    pub total_bytes: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_src: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dims: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub archive_entries: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictItemDto {
    pub name: String,
    pub source_path: String,
    pub target_path: String,
    pub source_size: u64,
    pub target_size: u64,
    pub source_modified: String,
    pub target_modified: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenWithAppDto {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub prog_id: Option<String>,
    pub invoke_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon_uri: Option<String>,
    pub is_default: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChecksumRowDto {
    pub name: String,
    pub path: String,
    pub hash: String,
    pub status: String, // "ok" | "mismatch" | "missing" | "error"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expected: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncRowDto {
    pub rel_path: String,
    pub left_size: String,
    pub right_size: String,
    pub left_bytes: u64,
    pub right_bytes: u64,
    pub action: String, // "copy_right" | "copy_left" | "equal" | "conflict"
    pub left_path: String,
    pub right_path: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffLineDto {
    pub ln: usize,
    pub kind: String, // "eq" | "add" | "del" | "mod"
    pub left: String,
    pub right: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHitDto {
    pub name: String,
    pub path: String,
    pub dir_path: String,
    pub is_dir: bool,
    pub size_bytes: u64,
    pub size_label: CompactStr,
    pub type_label: CompactStr,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modified: Option<CompactStr>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group: Option<u32>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteBookmarkDto {
    pub id: String,
    pub label: String,
    pub host: String,
    pub port: u16,
    pub user: String,
    pub remote_path: String,
    pub key_path: String,
    /// Remote scheme (`sftp`, `ftp`, `ftps`, `ftpes`, `webdav`, `webdavs`,
    /// `smb`). Empty in bookmarks saved before ADR 0063 — treated as `sftp`.
    /// Passwords are never part of a bookmark.
    #[serde(default)]
    pub scheme: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskUpdateDto {
    pub id: String,
    pub title: String,
    pub detail: String,
    pub progress: u8,
    pub speed: String,
    pub eta: String,
    pub status: String, // "running" | "paused" | "done" | "cancelled" | "failed"
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DependencyStatusDto {
    pub id: String,
    pub name: String,
    pub purpose: String,
    pub available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resolved_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    pub hint: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YaziMgrConfigDto {
    pub show_hidden: bool,
    pub sort_dir_first: bool,
    pub sort_by: String,
    pub sort_reverse: bool,
    pub linemode: String,
}
