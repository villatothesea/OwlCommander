//! Explorer outbound drag transport. It only offers filesystem items to the
//! Shell; it never selects an operation or writes files.

use anyhow::{Context as _, Result, bail};
use std::{os::windows::ffi::OsStrExt as _, path::Path};
use windows::core::{Interface as _, Type as _, implement};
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
use yazi_gui_engine::Location;

#[link(name = "shell32")]
unsafe extern "system" {
    fn SHCreateDataObject(
        folder: *const ITEMIDLIST,
        count: u32,
        items: *const *const ITEMIDLIST,
        inner: *mut std::ffi::c_void,
        iid: *const windows::core::GUID,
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

/// Runs a Shell-standard OLE drag for one local `file://` location on the UI
/// STA. The eventual Explorer drop effect is intentionally outside this API.
pub fn drag_location_to_explorer(location: &Location) -> Result<()> {
    let path = location.file_path()?;
    drag_file(path.as_path())
}

fn drag_file(path: &Path) -> Result<()> {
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
        let child = ILFindLastID(file_pidl.cast_const()).cast_const();
        let mut raw = std::ptr::null_mut();
        SHCreateDataObject(
            parent_pidl.cast_const(),
            1,
            [child].as_ptr(),
            std::ptr::null_mut(),
            &IDataObject::IID,
            &mut raw,
        )
        .ok()?;
        let data = IDataObject::from_abi(raw).context("Shell returned no drag data")?;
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
        bail!("Shell could not create item identifier: {}", path.display());
    }
    Ok(pidl)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_non_file_locations_before_starting_drag() {
        let location = Location::parse("remote://server/item").expect("remote");
        assert!(drag_location_to_explorer(&location).is_err());
    }
}
