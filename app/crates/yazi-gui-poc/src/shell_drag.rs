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
        UI::Shell::{Common::ITEMIDLIST, ILCreateFromPathW, ILFindLastID, ILFree, SHDoDragDrop},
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
pub fn drag_file(path: &Path) -> Result<()> {
    if !path.is_absolute() {
        bail!("Shell drag path must be absolute: {}", path.display());
    }
    let parent = path
        .parent()
        .context("Shell drag file must have a parent directory")?;

    let parent_pidl = pidl_for_path(parent)?;
    let file_pidl = match pidl_for_path(path) {
        Ok(pidl) => pidl,
        Err(error) => {
            unsafe { ILFree(Some(parent_pidl.cast_const())) };
            return Err(error);
        }
    };

    let result = (|| unsafe {
        // SHCreateDataObject requires an absolute parent folder PIDL plus a
        // child PIDL. Passing a full item PIDL as a child creates a malformed
        // data object which Explorer correctly rejects with the forbidden icon.
        let child = ILFindLastID(file_pidl.cast_const()).cast_const();
        let data = shell_data_object(parent_pidl.cast_const(), &[child])
            .context("create Explorer data object")?;
        assert_hdrop(&data).context("validate Explorer CF_HDROP payload")?;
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

    unsafe {
        ILFree(Some(file_pidl.cast_const()));
        ILFree(Some(parent_pidl.cast_const()));
    }
    result
}

fn pidl_for_path(path: &Path) -> Result<*mut ITEMIDLIST> {
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let pidl = unsafe { ILCreateFromPathW(PCWSTR(wide.as_ptr())) };
    if pidl.is_null() {
        bail!(
            "Shell could not create an item identifier: {}",
            path.display()
        );
    }
    Ok(pidl)
}

unsafe fn shell_data_object(
    folder: *const ITEMIDLIST,
    children: &[*const ITEMIDLIST],
) -> Result<IDataObject> {
    let mut raw = std::ptr::null_mut();
    unsafe {
        SHCreateDataObject(
            folder,
            children
                .len()
                .try_into()
                .context("too many dragged files")?,
            children.as_ptr(),
            std::ptr::null_mut(),
            &IDataObject::IID,
            &mut raw,
        )
        .ok()?;
        IDataObject::from_abi(raw).context("Shell returned no data object")
    }
}

unsafe fn assert_hdrop(data: &IDataObject) -> Result<()> {
    use windows::Win32::{
        System::Com::{DVASPECT_CONTENT, FORMATETC, TYMED_HGLOBAL},
        System::Ole::CF_HDROP,
    };

    let format = FORMATETC {
        cfFormat: CF_HDROP.0,
        ptd: std::ptr::null_mut(),
        dwAspect: DVASPECT_CONTENT.0,
        lindex: -1,
        tymed: TYMED_HGLOBAL.0 as u32,
    };
    if unsafe { data.QueryGetData(&format) } != S_OK {
        bail!("Shell data object does not advertise CF_HDROP");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_relative_paths_before_entering_the_ole_drag_loop() {
        let error = drag_file(Path::new("relative.txt")).expect_err("relative path must fail");
        assert!(error.to_string().contains("absolute"));
    }
}
