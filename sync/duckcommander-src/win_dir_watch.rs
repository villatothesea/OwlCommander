//! Windows directory watch via ReadDirectoryChangesW (optional native path).
//! Falls back: callers should keep using `fs_watch` 500ms poll when this is unavailable.
//!
//! Implemented without extra crates using `windows-sys`-free raw FFI when `cfg(windows)`.
//! On non-Windows this module is a no-op stub.

#![allow(dead_code)]

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;

/// Handle for a background watch; drop or `stop()` to end the thread.
pub struct DirWatch {
    stop: Arc<AtomicBool>,
    generation: Arc<AtomicU64>,
}

impl DirWatch {
    pub fn generation(&self) -> u64 {
        self.generation.load(Ordering::Relaxed)
    }

    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

impl Drop for DirWatch {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Start watching `path`. Returns None if native watch cannot be started.
/// On success, `generation` bumps when changes are observed (caller polls generation).
pub fn start_watch(path: &Path) -> Option<DirWatch> {
    #[cfg(not(windows))]
    {
        let _ = path;
        None
    }
    #[cfg(windows)]
    {
        start_watch_win(path)
    }
}

#[cfg(windows)]
fn start_watch_win(path: &Path) -> Option<DirWatch> {
    use std::os::windows::ffi::OsStrExt;

    let stop = Arc::new(AtomicBool::new(false));
    let generation = Arc::new(AtomicU64::new(0));
    let stop_t = stop.clone();
    let gen_t = generation.clone();
    let path_buf = path.to_path_buf();

    std::thread::Builder::new()
        .name("yazigpui-dir-watch".into())
        .spawn(move || {
            watch_loop(path_buf, stop_t, gen_t);
        })
        .ok()?;

    Some(DirWatch { stop, generation })
}

#[cfg(windows)]
fn watch_loop(path: PathBuf, stop: Arc<AtomicBool>, generation: Arc<AtomicU64>) {
    use std::os::windows::ffi::OsStrExt;

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn CreateFileW(
            name: *const u16,
            access: u32,
            share: u32,
            sa: *mut core::ffi::c_void,
            disposition: u32,
            flags: u32,
            template: *mut core::ffi::c_void,
        ) -> *mut core::ffi::c_void;
        fn ReadDirectoryChangesW(
            handle: *mut core::ffi::c_void,
            buffer: *mut u8,
            buflen: u32,
            watch_subtree: i32,
            filter: u32,
            bytes_ret: *mut u32,
            overlapped: *mut core::ffi::c_void,
            completion: *mut core::ffi::c_void,
        ) -> i32;
        fn CloseHandle(handle: *mut core::ffi::c_void) -> i32;
        fn CancelIoEx(handle: *mut core::ffi::c_void, overlapped: *mut core::ffi::c_void) -> i32;
    }

    const FILE_LIST_DIRECTORY: u32 = 0x0001;
    const FILE_SHARE_READ: u32 = 0x1;
    const FILE_SHARE_WRITE: u32 = 0x2;
    const FILE_SHARE_DELETE: u32 = 0x4;
    const OPEN_EXISTING: u32 = 3;
    const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x0200_0000;
    const INVALID: isize = -1;
    const FILTER: u32 = 0x0000_0001 // FILE_NOTIFY_CHANGE_FILE_NAME
        | 0x0000_0002 // DIR_NAME
        | 0x0000_0004 // ATTRIBUTES
        | 0x0000_0008 // SIZE
        | 0x0000_0010 // LAST_WRITE
        | 0x0000_0040; // CREATION

    let wide: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    let handle = unsafe {
        CreateFileW(
            wide.as_ptr(),
            FILE_LIST_DIRECTORY,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            std::ptr::null_mut(),
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS,
            std::ptr::null_mut(),
        )
    };
    if handle as isize == INVALID || handle.is_null() {
        return;
    }

    let mut buf = vec![0u8; 64 * 1024];
    while !stop.load(Ordering::Relaxed) {
        let mut returned = 0u32;
        let ok = unsafe {
            ReadDirectoryChangesW(
                handle,
                buf.as_mut_ptr(),
                buf.len() as u32,
                0, // this dir only
                FILTER,
                &mut returned,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        if ok == 0 {
            // Failed or cancelled — brief sleep then retry unless stopped
            std::thread::sleep(std::time::Duration::from_millis(200));
            if !path.is_dir() {
                break;
            }
            continue;
        }
        if returned > 0 {
            generation.fetch_add(1, Ordering::Relaxed);
        }
    }
    unsafe {
        let _ = CancelIoEx(handle, std::ptr::null_mut());
        CloseHandle(handle);
    }
}
