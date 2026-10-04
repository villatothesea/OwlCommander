//! Lightweight Windows file attributes (R/H/S/A) + optional owner via GetNamedSecurityInfo.
//! Prefer attributes; owner is best-effort and may return empty on failure.
#![allow(non_snake_case, dead_code)]

use std::path::Path;

/// Compact attribute flags for list columns, e.g. `"RHSA"` / `"A"` / `""`.
pub fn file_attr_flags(path: &Path) -> String {
    #[cfg(not(windows))]
    {
        let _ = path;
        String::new()
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        let Ok(meta) = std::fs::metadata(path) else {
            return String::new();
        };
        let a = meta.file_attributes();
        // FILE_ATTRIBUTE_* from winnt.h
        const READONLY: u32 = 0x1;
        const HIDDEN: u32 = 0x2;
        const SYSTEM: u32 = 0x4;
        const ARCHIVE: u32 = 0x20;
        let mut s = String::new();
        if a & READONLY != 0 {
            s.push('R');
        }
        if a & HIDDEN != 0 {
            s.push('H');
        }
        if a & SYSTEM != 0 {
            s.push('S');
        }
        if a & ARCHIVE != 0 {
            s.push('A');
        }
        s
    }
}

/// Owner display name via GetNamedSecurityInfoW + LookupAccountSidW. Empty on failure.
pub fn file_owner_name(path: &Path) -> String {
    #[cfg(not(windows))]
    {
        let _ = path;
        String::new()
    }
    #[cfg(windows)]
    {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;

        #[repr(C)]
        struct SID_NAME_USE(u32);

        const OWNER_SECURITY_INFORMATION: u32 = 0x1;
        const SE_FILE_OBJECT: u32 = 1;

        #[link(name = "advapi32")]
        unsafe extern "system" {
            fn GetNamedSecurityInfoW(
                pObjectName: *const u16,
                ObjectType: u32,
                SecurityInfo: u32,
                ppsidOwner: *mut *mut u8,
                ppsidGroup: *mut *mut u8,
                ppDacl: *mut *mut u8,
                ppSacl: *mut *mut u8,
                ppSecurityDescriptor: *mut *mut u8,
            ) -> u32;
            fn LookupAccountSidW(
                lpSystemName: *const u16,
                Sid: *mut u8,
                Name: *mut u16,
                cchName: *mut u32,
                ReferencedDomainName: *mut u16,
                cchReferencedDomainName: *mut u32,
                peUse: *mut u32,
            ) -> i32;
            fn LocalFree(h: *mut u8) -> *mut u8;
        }

        let wide: Vec<u16> = OsStr::new(path)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        unsafe {
            let mut psid_owner: *mut u8 = std::ptr::null_mut();
            let mut psd: *mut u8 = std::ptr::null_mut();
            let err = GetNamedSecurityInfoW(
                wide.as_ptr(),
                SE_FILE_OBJECT,
                OWNER_SECURITY_INFORMATION,
                &mut psid_owner,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                &mut psd,
            );
            if err != 0 || psid_owner.is_null() {
                if !psd.is_null() {
                    LocalFree(psd);
                }
                return String::new();
            }
            let mut name = vec![0u16; 256];
            let mut domain = vec![0u16; 256];
            let mut cch_name: u32 = 256;
            let mut cch_domain: u32 = 256;
            let mut pe_use: u32 = 0;
            let ok = LookupAccountSidW(
                std::ptr::null(),
                psid_owner,
                name.as_mut_ptr(),
                &mut cch_name,
                domain.as_mut_ptr(),
                &mut cch_domain,
                &mut pe_use,
            );
            if !psd.is_null() {
                LocalFree(psd);
            }
            if ok == 0 {
                return String::new();
            }
            let name_s = String::from_utf16_lossy(&name[..cch_name as usize]);
            let domain_s = String::from_utf16_lossy(&domain[..cch_domain as usize]);
            if domain_s.is_empty() {
                name_s
            } else {
                format!("{domain_s}\\{name_s}")
            }
        }
    }
}

/// Combined status detail for permissions/owner linemode.
pub fn permissions_detail(path: &Path, want_owner: bool) -> String {
    let attrs = file_attr_flags(path);
    if want_owner {
        let owner = file_owner_name(path);
        match (attrs.is_empty(), owner.is_empty()) {
            (true, true) => String::new(),
            (false, true) => attrs,
            (true, false) => owner,
            (false, false) => format!("{attrs} {owner}"),
        }
    } else {
        attrs
    }
}

/// Whether linemode should show the attributes column / kind suffix.
pub fn linemode_wants_attrs(linemode: &str) -> bool {
    let l = linemode.to_ascii_lowercase();
    l.contains("permissions") || l == "all" || l.contains("owner")
}

pub fn linemode_wants_owner(linemode: &str) -> bool {
    let l = linemode.to_ascii_lowercase();
    l.contains("owner") || l == "all"
}
