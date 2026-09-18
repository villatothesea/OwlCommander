//! Project-owned outbound Shell drag adapter.
//!
//! GPUI's frozen Windows backend accepts drops but does not initiate outbound
//! drags. This adapter deliberately uses the Shell's standard data object so
//! Explorer receives real filesystem PIDLs rather than an application-specific
//! clipboard format.

#![allow(unsafe_code)] // Windows COM ABI calls are isolated to this adapter.

use anyhow::{Context as _, Result, bail};
use std::{os::windows::ffi::OsStrExt as _, path::Path};
use windows::{
    Win32::{
        Foundation::{DRAGDROP_S_CANCEL, DRAGDROP_S_DROP, DRAGDROP_S_USEDEFAULTCURSORS, S_OK},
        System::{
            Com::IDataObject,
            Ole::{
                DROPEFFECT_COPY, DROPEFFECT_LINK, DROPEFFECT_MOVE, IDropSource, IDropSource_Impl,
            },
            SystemServices::MK_LBUTTON,
        },
        UI::Shell::{Common::ITEMIDLIST, ILCreateFromPathW, ILFree, SHDoDragDrop},
    },
    core::{HRESULT, PCWSTR},
};
use windows_core::{Interface as _, Type as _, implement};

#[link(name = "shell32")]
unsafe extern "system" {
    fn SHCreateDataObject(
        folder: *const ITEMIDLIST,
        count: u32,
        items: *const *const ITEMIDLIST,
        inner: *mut std::ffi::c_void,
        iid: *const windows_core::GUID,
        result: *mut *mut std::ffi::c_void,
    ) -> HRESULT;
}

#[implement(IDropSource)]
struct ShellDropSource;

impl IDropSource_Impl for ShellDropSource_Impl {
    fn QueryContinueDrag(
        &self,
        escape_pressed: windows::core::BOOL,
        key_state: windows::Win32::System::SystemServices::MODIFIERKEYS_FLAGS,
    ) -> HRESULT {
        if escape_pressed.as_bool() {
            DRAGDROP_S_CANCEL
        } else if key_state & MK_LBUTTON == MK_LBUTTON {
            S_OK
        } else {
            DRAGDROP_S_DROP
        }
    }

    fn GiveFeedback(&self, _: windows::Win32::System::Ole::DROPEFFECT) -> HRESULT {
        DRAGDROP_S_USEDEFAULTCURSORS
    }
}

/// Runs a synchronous Explorer-compatible OLE drag session on the UI STA.
///
/// `SHDoDragDrop` owns the modal loop and returns only after the user drops or
/// cancels. It does not mutate files itself; Explorer chooses the final effect.
pub fn drag_files(paths: &[&Path]) -> Result<()> {
    if paths.is_empty() {
        bail!("cannot start a Shell drag without files");
    }

    let mut pidls: Vec<*const ITEMIDLIST> = Vec::with_capacity(paths.len());
    for path in paths {
        if !path.is_absolute() {
            bail!("Shell drag path must be absolute: {}", path.display());
        }
        let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        let pidl = unsafe { ILCreateFromPathW(PCWSTR(wide.as_ptr())) };
        if pidl.is_null() {
            unsafe { free_pidls(&pidls) };
            bail!(
                "Shell could not create an item identifier: {}",
                path.display()
            );
        }
        pidls.push(pidl.cast_const());
    }

    let result = (|| unsafe {
        let data = shell_data_object(&pidls).context("create Explorer data object")?;
        let source: IDropSource = ShellDropSource.into();
        SHDoDragDrop(
            None,
            &data,
            &source,
            DROPEFFECT_COPY | DROPEFFECT_MOVE | DROPEFFECT_LINK,
        )
        .context("run Explorer drag loop")?;
        Ok(())
    })();

    unsafe { free_pidls(&pidls) };
    result
}

unsafe fn shell_data_object(pidls: &[*const ITEMIDLIST]) -> Result<IDataObject> {
    let mut raw = std::ptr::null_mut();
    unsafe {
        SHCreateDataObject(
            std::ptr::null(),
            pidls.len().try_into().context("too many dragged files")?,
            pidls.as_ptr(),
            std::ptr::null_mut(),
            &IDataObject::IID,
            &mut raw,
        )
        .ok()?;
        IDataObject::from_abi(raw).context("Shell returned no data object")
    }
}

unsafe fn free_pidls(pidls: &[*const ITEMIDLIST]) {
    for pidl in pidls {
        unsafe { ILFree(Some(*pidl)) };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_relative_paths_before_entering_the_ole_drag_loop() {
        let error = drag_files(&[Path::new("relative.txt")]).expect_err("relative path must fail");
        assert!(error.to_string().contains("absolute"));
    }
}
