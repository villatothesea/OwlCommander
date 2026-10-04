//! CF_HDROP system clipboard bridge (copy paths to/from Explorer).
#![allow(unsafe_code)]

use anyhow::{Context as _, Result, bail};
use std::time::Duration;
use std::{
    ffi::OsStr,
    mem,
    os::windows::ffi::{OsStrExt as _, OsStringExt as _},
    path::PathBuf,
};
use windows::Win32::{
    Foundation::HANDLE,
    System::{
        DataExchange::{
            CloseClipboard, EmptyClipboard, GetClipboardData, OpenClipboard, SetClipboardData,
        },
        Memory::{GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalUnlock},
        Ole::CF_HDROP,
    },
    UI::Shell::{DROPFILES, DragQueryFileW, HDROP},
};
use yazi_gui_engine::Location;

fn open_clipboard_brief() -> Result<()> {
    // Never block the UI thread waiting on another owner.
    for _ in 0..3 {
        match unsafe { OpenClipboard(None) } {
            Ok(()) => return Ok(()),
            Err(_) => std::thread::sleep(Duration::from_millis(5)),
        }
    }
    bail!("clipboard busy")
}

/// Place absolute paths on the Windows clipboard as `CF_HDROP`.
pub fn clipboard_set_hdrop(paths: &[PathBuf]) -> Result<()> {
    if paths.is_empty() {
        bail!("no paths");
    }
    let mut list: Vec<u16> = Vec::new();
    for path in paths {
        let wide: Vec<u16> = OsStr::new(path.as_os_str())
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        list.extend(wide);
    }
    list.push(0);

    let header_size = mem::size_of::<DROPFILES>();
    let bytes = header_size + list.len() * 2;
    unsafe {
        let hglobal = GlobalAlloc(GMEM_MOVEABLE, bytes).context("GlobalAlloc")?;
        let ptr = GlobalLock(hglobal) as *mut u8;
        if ptr.is_null() {
            bail!("GlobalLock failed");
        }
        let dropfiles = DROPFILES {
            pFiles: header_size as u32,
            pt: windows::Win32::Foundation::POINT { x: 0, y: 0 },
            fNC: false.into(),
            fWide: true.into(),
        };
        std::ptr::write(ptr as *mut DROPFILES, dropfiles);
        std::ptr::copy_nonoverlapping(
            list.as_ptr() as *const u8,
            ptr.add(header_size),
            list.len() * 2,
        );
        let _ = GlobalUnlock(hglobal);

        open_clipboard_brief()?;
        let result = (|| -> Result<()> {
            EmptyClipboard().context("EmptyClipboard")?;
            let handle = HANDLE(hglobal.0);
            SetClipboardData(CF_HDROP.0 as u32, Some(handle)).context("SetClipboardData")?;
            Ok(())
        })();
        let _ = CloseClipboard();
        result?;
    }
    Ok(())
}

/// Read `CF_HDROP` paths from the Windows clipboard (if present).
pub fn clipboard_get_hdrop() -> Result<Vec<PathBuf>> {
    unsafe {
        open_clipboard_brief()?;
        let result = (|| -> Result<Vec<PathBuf>> {
            let handle =
                GetClipboardData(CF_HDROP.0 as u32).context("GetClipboardData CF_HDROP")?;
            if handle.is_invalid() {
                bail!("empty HDROP");
            }
            let hdrop = HDROP(handle.0);
            let count = DragQueryFileW(hdrop, 0xFFFF_FFFF, None);
            let mut out = Vec::with_capacity(count as usize);
            for i in 0..count {
                let len = DragQueryFileW(hdrop, i, None) as usize;
                let mut buf = vec![0u16; len + 1];
                let written = DragQueryFileW(hdrop, i, Some(&mut buf));
                if written == 0 {
                    continue;
                }
                buf.truncate(written as usize);
                let os = std::ffi::OsString::from_wide(&buf);
                out.push(PathBuf::from(os));
            }
            Ok(out)
        })();
        let _ = CloseClipboard();
        result
    }
}

pub fn locations_to_paths(locations: &[Location]) -> Vec<PathBuf> {
    locations
        .iter()
        .filter_map(|loc| loc.file_path().ok())
        .collect()
}

pub fn paths_to_locations(paths: &[PathBuf]) -> Vec<Location> {
    paths
        .iter()
        .filter_map(|p| Location::file(p.to_string_lossy()).ok())
        .collect()
}
