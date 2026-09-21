//! Lightweight directory fingerprint for poll-based auto-refresh (no `notify` crate).
//! Also fingerprints parent dir so renames of the watched folder itself are noticed.
use std::path::Path;
use std::time::SystemTime;

/// Cheap fingerprint: entry count + max mtime secs + name hash mix.
pub fn dir_fingerprint(path: &str) -> u64 {
    let pb = Path::new(path);
    let self_fp = fingerprint_one(pb);
    let parent_fp = pb
        .parent()
        .map(|p| fingerprint_one(p))
        .unwrap_or(0);
    // Mix parent lightly so renames of cwd (parent listing change) refresh.
    self_fp
        .wrapping_mul(0x9E37_79B9_7F4A_7C15)
        .wrapping_add(parent_fp.wrapping_mul(0x85EB_CA77_C2B2_AE63))
}

fn fingerprint_one(pb: &Path) -> u64 {
    if !pb.is_dir() {
        return 0;
    }
    let mut count = 0u64;
    let mut max_mtime = 0u64;
    let mut name_mix = 0u64;
    let Ok(rd) = std::fs::read_dir(pb) else {
        return 0;
    };
    for ent in rd.flatten() {
        count += 1;
        let name = ent.file_name().to_string_lossy().into_owned();
        for b in name.as_bytes() {
            name_mix = name_mix.wrapping_mul(16777619).wrapping_add(*b as u64);
        }
        if let Ok(meta) = ent.metadata() {
            if let Ok(mtime) = meta.modified() {
                let secs = mtime
                    .duration_since(SystemTime::UNIX_EPOCH)
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                if secs > max_mtime {
                    max_mtime = secs;
                }
            }
            name_mix = name_mix.wrapping_add(meta.len());
        }
        if count > 50_000 {
            break;
        }
    }
    // Also fold directory's own mtime.
    if let Ok(meta) = std::fs::metadata(pb) {
        if let Ok(mtime) = meta.modified() {
            let secs = mtime
                .duration_since(SystemTime::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            max_mtime = max_mtime.max(secs);
        }
    }
    count
        .wrapping_mul(0x9E37_79B9_7F4A_7C15)
        .wrapping_add(max_mtime)
        .wrapping_add(name_mix)
}

/// Recommended poll interval (ms). Faster than 1s for snappier GUI refresh.
pub const POLL_MS: u64 = 500;
/// Debounce window after a fingerprint change before refresh (ms).
pub const DEBOUNCE_MS: u64 = 200;
