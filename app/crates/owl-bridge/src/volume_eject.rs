//! Removable media: bus/media probe, lock-aware safe eject (roadmap v0.2.02
//! item 4, ADR 0075 §7).
//!
//! * [`probe_drive_media`] — `IOCTL_STORAGE_QUERY_PROPERTY` on `\\.\X:` (opened
//!   with **no** access rights, so it never spins media up or needs elevation)
//!   → bus type + seek penalty → `usb` / `sd` / `hdd` / `ssd` / `cd`, and
//!   whether the volume belongs in the Removable block (USB/SD/1394 disks that
//!   Windows reports as *fixed* included).
//! * [`find_volume_lockers`] — which processes hold files open on the volume:
//!   `NtQuerySystemInformation(SystemExtendedHandleInformation)` filtered to
//!   File objects, each duplicated into this process and resolved with
//!   `GetFinalPathNameByHandleW` (only `FILE_TYPE_DISK` handles and never the
//!   access masks known to block on pipes), plus processes whose image runs
//!   from the volume. Read-only; runs on a worker thread with a timeout.
//! * [`release_lockers`] — graceful close through the Restart Manager
//!   (`RmShutdown`, no force), or, only when the caller passes `force` *and*
//!   the user confirmed, the guarded `sysmon::kill_process` path (critical
//!   processes and the bridge itself are refused there).
//! * [`safe_eject`] — `FSCTL_LOCK_VOLUME` → `FSCTL_DISMOUNT_VOLUME` →
//!   allow removal → `IOCTL_STORAGE_EJECT_MEDIA`, falling back to the Shell
//!   "Eject" verb for devices without ejectable media. A volume that cannot be
//!   locked is **not** ejected: the caller gets the locker list instead.
//!
//! None of this writes file contents; it does not go through the write
//! dispatcher (like End Task, decision 0062) and touches no STA COM object.

#![allow(unsafe_code)]

use anyhow::{Context as _, Result, bail};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap};
use std::ffi::c_void;
use std::time::Duration;

type RawHandle = isize;
const INVALID_HANDLE: RawHandle = -1;

const GENERIC_READ: u32 = 0x8000_0000;
const GENERIC_WRITE: u32 = 0x4000_0000;
const FILE_SHARE_READ: u32 = 0x1;
const FILE_SHARE_WRITE: u32 = 0x2;
const OPEN_EXISTING: u32 = 3;
const FILE_TYPE_DISK: u32 = 1;
const PROCESS_DUP_HANDLE: u32 = 0x0040;
const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
const DUPLICATE_SAME_ACCESS: u32 = 0x2;

const IOCTL_STORAGE_GET_DEVICE_NUMBER: u32 = 0x002D_1080;
const IOCTL_STORAGE_QUERY_PROPERTY: u32 = 0x002D_1400;
const IOCTL_STORAGE_MEDIA_REMOVAL: u32 = 0x002D_4804;
const IOCTL_STORAGE_EJECT_MEDIA: u32 = 0x002D_4808;
const FSCTL_LOCK_VOLUME: u32 = 0x0009_0018;
const FSCTL_DISMOUNT_VOLUME: u32 = 0x0009_0020;

const DIGCF_PRESENT: u32 = 0x0000_0002;
const DIGCF_DEVICEINTERFACE: u32 = 0x0000_0010;
const DN_REMOVABLE: u32 = 0x0000_4000;
const CR_SUCCESS: u32 = 0;
const CR_REMOVE_VETOED: u32 = 0x0000_0017;

const STORAGE_DEVICE_PROPERTY: u32 = 0;
const STORAGE_DEVICE_SEEK_PENALTY_PROPERTY: u32 = 7;

const SYSTEM_EXTENDED_HANDLE_INFORMATION: u32 = 64;
const STATUS_INFO_LENGTH_MISMATCH: i32 = 0xC000_0004_u32 as i32;
/// Access masks of synchronous pipe handles that block path queries (the same
/// skip-list Process Explorer–style tools use).
const HANGING_ACCESS_MASKS: [u32; 4] = [0x0012_019f, 0x001a_019f, 0x0012_0189, 0x0010_0000];

#[repr(C)]
struct StoragePropertyQuery {
    property_id: u32,
    query_type: u32,
    additional: [u8; 1],
}

#[repr(C)]
#[derive(Clone, Copy)]
struct HandleEntryEx {
    object: usize,
    pid: usize,
    handle: usize,
    granted_access: u32,
    creator_back_trace_index: u16,
    object_type_index: u16,
    attributes: u32,
    reserved: u32,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct FileTime {
    low: u32,
    high: u32,
}

#[repr(C)]
struct RmUniqueProcess {
    pid: u32,
    start_time: FileTime,
}

#[link(name = "kernel32", kind = "raw-dylib")]
unsafe extern "system" {
    fn CreateFileW(
        name: *const u16,
        access: u32,
        share: u32,
        sa: *mut c_void,
        disposition: u32,
        flags: u32,
        template: RawHandle,
    ) -> RawHandle;
    fn DeviceIoControl(
        h: RawHandle,
        code: u32,
        inbuf: *mut c_void,
        inlen: u32,
        outbuf: *mut c_void,
        outlen: u32,
        returned: *mut u32,
        overlapped: *mut c_void,
    ) -> i32;
    fn CloseHandle(h: RawHandle) -> i32;
    fn OpenProcess(access: u32, inherit: i32, pid: u32) -> RawHandle;
    fn GetCurrentProcess() -> RawHandle;
    fn GetCurrentProcessId() -> u32;
    fn DuplicateHandle(
        src_proc: RawHandle,
        src: RawHandle,
        dst_proc: RawHandle,
        dst: *mut RawHandle,
        access: u32,
        inherit: i32,
        options: u32,
    ) -> i32;
    fn GetFileType(h: RawHandle) -> u32;
    fn GetFinalPathNameByHandleW(h: RawHandle, buf: *mut u16, len: u32, flags: u32) -> u32;
    fn GetProcessTimes(
        h: RawHandle,
        creation: *mut FileTime,
        exit: *mut FileTime,
        kernel: *mut FileTime,
        user: *mut FileTime,
    ) -> i32;
}

#[link(name = "ntdll", kind = "raw-dylib")]
unsafe extern "system" {
    fn NtQuerySystemInformation(class: u32, buf: *mut c_void, len: u32, ret: *mut u32) -> i32;
}

#[link(name = "rstrtmgr", kind = "raw-dylib")]
unsafe extern "system" {
    fn RmStartSession(session: *mut u32, flags: u32, key: *mut u16) -> u32;
    fn RmRegisterResources(
        session: u32,
        n_files: u32,
        files: *const *const u16,
        n_apps: u32,
        apps: *const RmUniqueProcess,
        n_services: u32,
        services: *const *const u16,
    ) -> u32;
    fn RmShutdown(session: u32, flags: u32, callback: *mut c_void) -> u32;
    fn RmEndSession(session: u32) -> u32;
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct GuidRaw {
    data1: u32,
    data2: u16,
    data3: u16,
    data4: [u8; 8],
}

static GUID_DEVINTERFACE_DISK: GuidRaw = GuidRaw {
    data1: 0x53f5_6307,
    data2: 0xb6bf,
    data3: 0x11d0,
    data4: [0x94, 0xf2, 0x00, 0xa0, 0xc9, 0x1e, 0xfb, 0x8b],
};

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct StorageDeviceNumber {
    device_type: u32,
    device_number: u32,
    partition_number: u32,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct SpDeviceInterfaceData {
    cb_size: u32,
    interface_class_guid: GuidRaw,
    flags: u32,
    reserved: usize,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct SpDevinfoData {
    cb_size: u32,
    class_guid: GuidRaw,
    dev_inst: u32,
    reserved: usize,
}

#[link(name = "setupapi", kind = "raw-dylib")]
unsafe extern "system" {
    fn SetupDiGetClassDevsW(
        class_guid: *const GuidRaw,
        enumerator: *const u16,
        hwnd_parent: RawHandle,
        flags: u32,
    ) -> RawHandle;
    fn SetupDiEnumDeviceInterfaces(
        dev_info_set: RawHandle,
        dev_info_data: *mut SpDevinfoData,
        interface_class_guid: *const GuidRaw,
        member_index: u32,
        device_interface_data: *mut SpDeviceInterfaceData,
    ) -> i32;
    fn SetupDiGetDeviceInterfaceDetailW(
        dev_info_set: RawHandle,
        device_interface_data: *mut SpDeviceInterfaceData,
        device_interface_detail_data: *mut u8,
        device_interface_detail_data_size: u32,
        required_size: *mut u32,
        device_info_data: *mut SpDevinfoData,
    ) -> i32;
    fn SetupDiDestroyDeviceInfoList(dev_info_set: RawHandle) -> i32;
}

#[link(name = "cfgmgr32", kind = "raw-dylib")]
unsafe extern "system" {
    fn CM_Get_Parent(parent: *mut u32, dev_inst: u32, flags: u32) -> u32;
    fn CM_Get_DevNode_Status(
        status: *mut u32,
        problem_number: *mut u32,
        dev_inst: u32,
        flags: u32,
    ) -> u32;
    fn CM_Request_Device_EjectW(
        dev_inst: u32,
        veto_type: *mut u32,
        veto_name: *mut u16,
        name_len: u32,
        flags: u32,
    ) -> u32;
}

struct Owned(RawHandle);
impl Drop for Owned {
    fn drop(&mut self) {
        if self.0 != 0 && self.0 != INVALID_HANDLE {
            unsafe { CloseHandle(self.0) };
        }
    }
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// `"e:\\"`, `"E:"`, `"E:\\some\\dir"` → `'E'`.
pub fn drive_letter(raw: &str) -> Result<char> {
    let t = raw.trim();
    let mut chars = t.chars();
    match (chars.next(), chars.next()) {
        (Some(c), Some(':')) if c.is_ascii_alphabetic() => Ok(c.to_ascii_uppercase()),
        _ => bail!("Not a drive path: {raw}"),
    }
}

fn open_volume(letter: char, access: u32) -> Option<Owned> {
    let name = wide(&format!("\\\\.\\{letter}:"));
    let h = unsafe {
        CreateFileW(
            name.as_ptr(),
            access,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            std::ptr::null_mut(),
            OPEN_EXISTING,
            0,
            0,
        )
    };
    (h != INVALID_HANDLE && h != 0).then_some(Owned(h))
}

fn ioctl(h: &Owned, code: u32, input: &mut [u8], output: &mut [u8]) -> Option<u32> {
    let mut returned = 0u32;
    let ok = unsafe {
        DeviceIoControl(
            h.0,
            code,
            if input.is_empty() {
                std::ptr::null_mut()
            } else {
                input.as_mut_ptr().cast()
            },
            input.len() as u32,
            if output.is_empty() {
                std::ptr::null_mut()
            } else {
                output.as_mut_ptr().cast()
            },
            output.len() as u32,
            &mut returned,
            std::ptr::null_mut(),
        )
    };
    (ok != 0).then_some(returned)
}

// --- Media probe --------------------------------------------------------------

/// Storage bus types (`STORAGE_BUS_TYPE`).
pub mod bus {
    pub const IEEE1394: u32 = 0x4;
    pub const USB: u32 = 0x7;
    pub const SD: u32 = 0xC;
    pub const MMC: u32 = 0xD;
}

/// Pure classification: `(media, removable)` from the Win32 drive type, the
/// storage bus and the seek penalty. External disks on USB / 1394 / SD buses
/// are removable even when Windows calls them `fixed`.
pub fn classify_media(
    drive_type: &str,
    bus_type: Option<u32>,
    seek_penalty: Option<bool>,
) -> (Option<&'static str>, bool) {
    let spinning = |p: Option<bool>| match p {
        Some(true) => Some("hdd"),
        Some(false) => Some("ssd"),
        None => None,
    };
    match drive_type {
        "cdrom" => (Some("cd"), true),
        "remote" | "ramdisk" => (None, false),
        "removable" => match bus_type {
            Some(bus::SD) | Some(bus::MMC) => (Some("sd"), true),
            _ => (Some("usb"), true),
        },
        _ => match bus_type {
            Some(bus::SD) | Some(bus::MMC) => (Some("sd"), true),
            Some(bus::USB) | Some(bus::IEEE1394) => {
                (Some(spinning(seek_penalty).unwrap_or("usb")), true)
            }
            _ => (spinning(seek_penalty), false),
        },
    }
}

fn query_property(h: &Owned, property: u32, out: &mut [u8]) -> Option<u32> {
    let q = StoragePropertyQuery {
        property_id: property,
        query_type: 0,
        additional: [0],
    };
    let mut input = unsafe {
        std::slice::from_raw_parts(
            (&q as *const StoragePropertyQuery).cast::<u8>(),
            std::mem::size_of::<StoragePropertyQuery>(),
        )
    }
    .to_vec();
    ioctl(h, IOCTL_STORAGE_QUERY_PROPERTY, &mut input, out)
}

/// Bus type + seek penalty of drive `X:` (None when the device does not say).
pub fn probe_drive_bus(letter: char) -> (Option<u32>, Option<bool>) {
    let Some(h) = open_volume(letter, 0) else {
        return (None, None);
    };
    let mut desc = [0u8; 512];
    let bus = query_property(&h, STORAGE_DEVICE_PROPERTY, &mut desc)
        .filter(|&n| n >= 32)
        .map(|_| u32::from_le_bytes([desc[28], desc[29], desc[30], desc[31]]));
    let mut seek = [0u8; 16];
    let penalty = query_property(&h, STORAGE_DEVICE_SEEK_PENALTY_PROPERTY, &mut seek)
        .filter(|&n| n >= 9)
        .map(|_| seek[8] != 0);
    (bus, penalty)
}

/// `(media, removable)` for a drive root, cached per root + size so the
/// periodic drive refresh does not re-query every device.
pub fn probe_drive_media(root: &str, drive_type: &str, total_bytes: u64) -> (Option<String>, bool) {
    use std::sync::{Mutex, OnceLock};
    type Cache = Mutex<HashMap<(String, u64), (Option<String>, bool)>>;
    static CACHE: OnceLock<Cache> = OnceLock::new();
    let key = (root.to_ascii_uppercase(), total_bytes);
    let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Some(hit) = cache.lock().ok().and_then(|c| c.get(&key).cloned()) {
        return hit;
    }
    let (bus, penalty) = match (drive_type, drive_letter(root)) {
        ("remote", _) | ("ramdisk", _) | (_, Err(_)) => (None, None),
        (_, Ok(l)) => probe_drive_bus(l),
    };
    let (media, removable) = classify_media(drive_type, bus, penalty);
    let out = (media.map(String::from), removable);
    if let Ok(mut c) = cache.lock() {
        c.insert(key, out.clone());
    }
    out
}

// --- Lock inspection -------------------------------------------------------------

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VolumeLocker {
    pub pid: u32,
    pub name: String,
    pub exe_path: Option<String>,
    /// Open files on the volume (deduplicated, at most 8 shown).
    pub files: Vec<String>,
    pub file_count: usize,
    /// The process image itself runs from the volume.
    pub runs_from_volume: bool,
    /// Critical / own process: the UI must not offer to end it.
    pub protected: bool,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LockReport {
    pub root: String,
    pub lockers: Vec<VolumeLocker>,
    /// Processes whose handles could not be inspected (access denied: not elevated).
    pub uninspected: u32,
}

/// `\\?\E:\dir\f.txt` / `\\?\UNC\...` → `E:\dir\f.txt`; other forms unchanged.
pub fn strip_verbatim(p: &str) -> String {
    p.strip_prefix("\\\\?\\").unwrap_or(p).to_string()
}

/// Does `path` live on drive `letter`? (`E:\x`, `e:\`, `\\?\E:\x`)
pub fn path_on_drive(path: &str, letter: char) -> bool {
    let p = strip_verbatim(path);
    let mut c = p.chars();
    matches!((c.next(), c.next()), (Some(d), Some(':')) if d.eq_ignore_ascii_case(&letter))
}

/// Group `(pid, path)` hits into one row per process (pure; exported for tests).
pub fn group_lockers(
    hits: &[(u32, String)],
    image_hits: &[u32],
    names: &HashMap<u32, (String, Option<String>)>,
    is_protected: impl Fn(u32, &str) -> bool,
) -> Vec<VolumeLocker> {
    let mut by_pid: BTreeMap<u32, Vec<String>> = BTreeMap::new();
    for (pid, path) in hits {
        let files = by_pid.entry(*pid).or_default();
        if !files.iter().any(|f| f.eq_ignore_ascii_case(path)) {
            files.push(path.clone());
        }
    }
    for pid in image_hits {
        by_pid.entry(*pid).or_default();
    }
    by_pid
        .into_iter()
        .map(|(pid, mut files)| {
            files.sort_by_key(|f| f.to_ascii_lowercase());
            let (name, exe) = names
                .get(&pid)
                .cloned()
                .unwrap_or_else(|| (format!("PID {pid}"), None));
            let file_count = files.len();
            files.truncate(8);
            VolumeLocker {
                protected: is_protected(pid, &name),
                runs_from_volume: image_hits.contains(&pid),
                pid,
                name,
                exe_path: exe,
                files,
                file_count,
            }
        })
        .collect()
}

fn query_handle_table() -> Result<Vec<HandleEntryEx>> {
    let mut len: u32 = 1 << 20;
    for _ in 0..8 {
        let mut buf = vec![0u8; len as usize];
        let mut ret = 0u32;
        let status = unsafe {
            NtQuerySystemInformation(
                SYSTEM_EXTENDED_HANDLE_INFORMATION,
                buf.as_mut_ptr().cast(),
                len,
                &mut ret,
            )
        };
        if status == STATUS_INFO_LENGTH_MISMATCH {
            len = ret.max(len.saturating_mul(2)).saturating_add(1 << 16);
            continue;
        }
        if status < 0 {
            bail!("NtQuerySystemInformation failed: 0x{:08x}", status as u32);
        }
        let header = std::mem::size_of::<usize>() * 2;
        if buf.len() < header {
            bail!("Handle table reply too short");
        }
        let count = usize::from_ne_bytes(buf[..std::mem::size_of::<usize>()].try_into()?);
        let entry = std::mem::size_of::<HandleEntryEx>();
        let max = (buf.len() - header) / entry;
        let n = count.min(max);
        let mut out = Vec::with_capacity(n);
        for i in 0..n {
            let off = header + i * entry;
            // SAFETY: `off + entry <= buf.len()` by construction of `max`.
            let e =
                unsafe { std::ptr::read_unaligned(buf.as_ptr().add(off).cast::<HandleEntryEx>()) };
            out.push(e);
        }
        return Ok(out);
    }
    bail!("Handle table kept growing")
}

/// The `ObjectTypeIndex` of File objects on this OS build, learnt from a file
/// handle this process opens itself.
fn file_object_type_index(table: &[HandleEntryEx], own_file: RawHandle) -> Option<u16> {
    let me = unsafe { GetCurrentProcessId() } as usize;
    table
        .iter()
        .find(|e| e.pid == me && e.handle == own_file as usize)
        .map(|e| e.object_type_index)
}

fn final_path(h: RawHandle) -> Option<String> {
    if unsafe { GetFileType(h) } != FILE_TYPE_DISK {
        return None;
    }
    let mut buf = vec![0u16; 1024];
    let n = unsafe { GetFinalPathNameByHandleW(h, buf.as_mut_ptr(), buf.len() as u32, 0) };
    if n == 0 || n as usize >= buf.len() {
        return None;
    }
    Some(strip_verbatim(&String::from_utf16_lossy(
        &buf[..n as usize],
    )))
}

fn scan_lockers(letter: char, include_self: bool) -> Result<LockReport> {
    // A file handle of our own reveals the File object type index.
    let probe_path = std::env::current_exe().context("current_exe")?;
    let probe = std::fs::File::open(&probe_path).context("open probe file")?;
    #[allow(clippy::as_conversions)]
    let probe_handle = {
        use std::os::windows::io::AsRawHandle;
        probe.as_raw_handle() as RawHandle
    };
    let table = query_handle_table()?;
    let file_type = file_object_type_index(&table, probe_handle);
    let me = unsafe { GetCurrentProcessId() };
    let current = unsafe { GetCurrentProcess() };

    let mut hits: Vec<(u32, String)> = Vec::new();
    let mut proc_handles: HashMap<u32, Option<Owned>> = HashMap::new();
    let mut denied: std::collections::HashSet<u32> = Default::default();
    for e in &table {
        let pid = e.pid as u32;
        if pid == 0 || pid == 4 || (pid == me && !include_self) {
            continue;
        }
        if let Some(ft) = file_type
            && e.object_type_index != ft
        {
            continue;
        }
        if HANGING_ACCESS_MASKS.contains(&e.granted_access) {
            continue;
        }
        if pid == me && e.handle == probe_handle as usize {
            continue;
        }
        let src = proc_handles.entry(pid).or_insert_with(|| {
            if pid == me {
                return Some(Owned(0)); // pseudo: duplicate from ourselves
            }
            let h = unsafe { OpenProcess(PROCESS_DUP_HANDLE, 0, pid) };
            (h != 0 && h != INVALID_HANDLE).then_some(Owned(h))
        });
        let src_proc = match src {
            Some(o) if o.0 == 0 => current,
            Some(o) => o.0,
            None => {
                denied.insert(pid);
                continue;
            }
        };
        let mut dup: RawHandle = 0;
        let ok = unsafe {
            DuplicateHandle(
                src_proc,
                e.handle as RawHandle,
                current,
                &mut dup,
                0,
                0,
                DUPLICATE_SAME_ACCESS,
            )
        };
        if ok == 0 || dup == 0 {
            continue;
        }
        let dup = Owned(dup);
        if let Some(path) = final_path(dup.0)
            && path_on_drive(&path, letter)
        {
            hits.push((pid, path));
        }
    }
    drop(probe);

    let (procs, _) = crate::sysmon::snapshot_processes()?;
    let mut names: HashMap<u32, (String, Option<String>)> = HashMap::new();
    let mut image_hits = Vec::new();
    for p in &procs {
        names.insert(p.pid, (p.name.clone(), p.exe_path.clone()));
        if (p.pid != me || include_self)
            && p.exe_path
                .as_deref()
                .is_some_and(|x| path_on_drive(x, letter))
        {
            image_hits.push(p.pid);
        }
    }
    let lockers = group_lockers(&hits, &image_hits, &names, |pid, name| {
        pid == me || crate::sysmon::is_critical_process(pid, name)
    });
    Ok(LockReport {
        root: format!("{letter}:\\"),
        lockers,
        uninspected: denied.len() as u32,
    })
}

/// Processes holding files open on (or running from) the volume of `root`.
/// Bounded: gives up after `timeout` rather than blocking the caller.
pub fn find_volume_lockers(root: &str, timeout: Duration) -> Result<LockReport> {
    find_volume_lockers_inner(root, timeout, false)
}

fn find_volume_lockers_inner(
    root: &str,
    timeout: Duration,
    include_self: bool,
) -> Result<LockReport> {
    let letter = drive_letter(root)?;
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::Builder::new()
        .name("owl-volume-lockers".into())
        .spawn(move || {
            let _ = tx.send(scan_lockers(letter, include_self));
        })
        .context("spawn lock scan")?;
    rx.recv_timeout(timeout)
        .map_err(|_| anyhow::anyhow!("Lock scan of {letter}: timed out"))?
}

// --- Release ------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseReport {
    pub closed: Vec<u32>,
    pub failed: Vec<(u32, String)>,
}

fn process_start_time(pid: u32) -> Option<FileTime> {
    let h = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if h == 0 || h == INVALID_HANDLE {
        return None;
    }
    let h = Owned(h);
    let (mut c, mut e, mut k, mut u) = Default::default();
    (unsafe { GetProcessTimes(h.0, &mut c, &mut e, &mut k, &mut u) } != 0).then_some(c)
}

fn graceful_close(pids: &[u32]) -> Result<()> {
    let mut session = 0u32;
    let mut key = [0u16; 33];
    let rc = unsafe { RmStartSession(&mut session, 0, key.as_mut_ptr()) };
    if rc != 0 {
        bail!("Restart Manager unavailable (error {rc})");
    }
    struct Session(u32);
    impl Drop for Session {
        fn drop(&mut self) {
            unsafe { RmEndSession(self.0) };
        }
    }
    let _s = Session(session);
    let apps: Vec<RmUniqueProcess> = pids
        .iter()
        .filter_map(|&pid| {
            process_start_time(pid).map(|start_time| RmUniqueProcess { pid, start_time })
        })
        .collect();
    if apps.is_empty() {
        return Ok(());
    }
    let rc = unsafe {
        RmRegisterResources(
            session,
            0,
            std::ptr::null(),
            apps.len() as u32,
            apps.as_ptr(),
            0,
            std::ptr::null(),
        )
    };
    if rc != 0 {
        bail!("Restart Manager could not register the processes (error {rc})");
    }
    // flags 0 = graceful: apps get the normal close request and may refuse.
    let rc = unsafe { RmShutdown(session, 0, std::ptr::null_mut()) };
    if rc != 0 {
        bail!("Some applications refused to close (Restart Manager error {rc})");
    }
    Ok(())
}

/// Release the volume: ask `pids` to close (Restart Manager, graceful), or —
/// with `force`, which the UI only sends after an explicit confirmation — end
/// them through the guarded kill path. Protected processes are always refused.
pub fn release_lockers(pids: &[u32], force: bool) -> Result<ReleaseReport> {
    let (procs, _) = crate::sysmon::snapshot_processes()?;
    let me = std::process::id();
    let mut report = ReleaseReport::default();
    let mut targets = Vec::new();
    for &pid in pids {
        match procs.iter().find(|p| p.pid == pid) {
            None => report.closed.push(pid), // already gone
            Some(p) if pid == me || crate::sysmon::is_critical_process(pid, &p.name) => {
                report
                    .failed
                    .push((pid, format!("{} is protected", p.name)));
            }
            Some(p) => targets.push((pid, p.name.clone())),
        }
    }
    if force {
        for (pid, name) in targets {
            match crate::sysmon::kill_process(pid, Some(&name), true) {
                Ok(_) => report.closed.push(pid),
                Err(e) => report.failed.push((pid, format!("{e:#}"))),
            }
        }
    } else {
        let ids: Vec<u32> = targets.iter().map(|(p, _)| *p).collect();
        let res = graceful_close(&ids);
        std::thread::sleep(Duration::from_millis(300));
        let (after, _) = crate::sysmon::snapshot_processes()?;
        for (pid, name) in targets {
            if after.iter().any(|p| p.pid == pid) {
                let why = match &res {
                    Err(e) => format!("{e:#}"),
                    Ok(()) => format!("{name} did not close"),
                };
                report.failed.push((pid, why));
            } else {
                report.closed.push(pid);
            }
        }
    }
    Ok(report)
}

// --- Eject ------------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EjectOutcome {
    pub ejected: bool,
    pub message: String,
    /// Set when the volume is in use: who holds it.
    pub lockers: Option<LockReport>,
}

struct DevInfoSet(RawHandle);
impl Drop for DevInfoSet {
    fn drop(&mut self) {
        if self.0 != 0 && self.0 != INVALID_HANDLE {
            unsafe { SetupDiDestroyDeviceInfoList(self.0) };
        }
    }
}

fn volume_storage_number(letter: char) -> Option<StorageDeviceNumber> {
    let h = open_volume(letter, 0)?;
    let mut sdn = StorageDeviceNumber::default();
    let out = unsafe {
        std::slice::from_raw_parts_mut(
            (&raw mut sdn).cast::<u8>(),
            std::mem::size_of::<StorageDeviceNumber>(),
        )
    };
    ioctl(&h, IOCTL_STORAGE_GET_DEVICE_NUMBER, &mut [], out)?;
    Some(sdn)
}

fn find_disk_devinst(target: StorageDeviceNumber) -> Option<u32> {
    let hdev = unsafe {
        SetupDiGetClassDevsW(
            &raw const GUID_DEVINTERFACE_DISK,
            std::ptr::null(),
            0,
            DIGCF_PRESENT | DIGCF_DEVICEINTERFACE,
        )
    };
    if hdev == 0 || hdev == INVALID_HANDLE {
        return None;
    }
    let _guard = DevInfoSet(hdev);
    let mut idx = 0u32;
    let detail_cb = if std::mem::size_of::<usize>() == 8 {
        8u32
    } else {
        6u32
    };
    loop {
        let mut ifdata = SpDeviceInterfaceData {
            cb_size: std::mem::size_of::<SpDeviceInterfaceData>() as u32,
            ..Default::default()
        };
        if unsafe {
            SetupDiEnumDeviceInterfaces(
                hdev,
                std::ptr::null_mut(),
                &raw const GUID_DEVINTERFACE_DISK,
                idx,
                &raw mut ifdata,
            )
        } == 0
        {
            break;
        }
        idx += 1;
        let mut req = 0u32;
        unsafe {
            SetupDiGetDeviceInterfaceDetailW(
                hdev,
                &raw mut ifdata,
                std::ptr::null_mut(),
                0,
                &raw mut req,
                std::ptr::null_mut(),
            );
        }
        if req <= 4 {
            continue;
        }
        let mut buf = vec![0u8; req as usize];
        buf[..4].copy_from_slice(&detail_cb.to_le_bytes());
        let mut devinfo = SpDevinfoData {
            cb_size: std::mem::size_of::<SpDevinfoData>() as u32,
            ..Default::default()
        };
        if unsafe {
            SetupDiGetDeviceInterfaceDetailW(
                hdev,
                &raw mut ifdata,
                buf.as_mut_ptr(),
                req,
                std::ptr::null_mut(),
                &raw mut devinfo,
            )
        } == 0
        {
            continue;
        }
        let path_w: Vec<u16> = buf[4..]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|&[lo, hi]| u16::from_le_bytes([lo, hi]))
            .collect();
        let h = unsafe {
            CreateFileW(
                path_w.as_ptr(),
                0,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                std::ptr::null_mut(),
                OPEN_EXISTING,
                0,
                0,
            )
        };
        if h == 0 || h == INVALID_HANDLE {
            continue;
        }
        let h = Owned(h);
        let mut sdn = StorageDeviceNumber::default();
        let out = unsafe {
            std::slice::from_raw_parts_mut(
                (&raw mut sdn).cast::<u8>(),
                std::mem::size_of::<StorageDeviceNumber>(),
            )
        };
        if ioctl(&h, IOCTL_STORAGE_GET_DEVICE_NUMBER, &mut [], out).is_some()
            && sdn.device_type == target.device_type
            && sdn.device_number == target.device_number
        {
            return Some(devinfo.dev_inst);
        }
    }
    None
}

fn removable_eject_devinst(disk_devinst: u32) -> u32 {
    let mut cur = disk_devinst;
    for _ in 0..4 {
        let mut status = 0u32;
        let mut problem = 0u32;
        if unsafe { CM_Get_DevNode_Status(&raw mut status, &raw mut problem, cur, 0) } == CR_SUCCESS
            && (status & DN_REMOVABLE) != 0
        {
            return cur;
        }
        let mut parent = 0u32;
        if unsafe { CM_Get_Parent(&raw mut parent, cur, 0) } != CR_SUCCESS || parent == 0 {
            break;
        }
        cur = parent;
    }
    let mut parent = 0u32;
    if unsafe { CM_Get_Parent(&raw mut parent, disk_devinst, 0) } == CR_SUCCESS && parent != 0 {
        parent
    } else {
        disk_devinst
    }
}

fn format_veto(veto_type: u32, name: &str) -> String {
    let kind = match veto_type {
        1 => "legacy device",
        2 => "pending close",
        3 => "open handle",
        4 => "outstanding open",
        5 => "device driver",
        6 => "window/app",
        7 => "critical service",
        8 => "device busy",
        9 => "non-removable",
        10 => "insufficient power",
        11 => "query veto",
        _ => "in use",
    };
    if name.trim().is_empty() {
        kind.to_string()
    } else {
        format!("{kind}: {}", name.trim())
    }
}

/// Ask Windows PnP (`CM_Request_Device_EjectW`) to safely flush, dismount,
/// and eject the volume's removable parent device, falling back to Shell "Eject".
fn pnp_eject_drive(letter: char) -> Result<()> {
    if let Some(sdn) = volume_storage_number(letter)
        && let Some(disk) = find_disk_devinst(sdn)
    {
        let target = removable_eject_devinst(disk);
        let mut veto_type = 0u32;
        let mut veto_buf = vec![0u16; 512];
        let cr = unsafe {
            CM_Request_Device_EjectW(
                target,
                &raw mut veto_type,
                veto_buf.as_mut_ptr(),
                veto_buf.len() as u32,
                0,
            )
        };
        if cr == CR_SUCCESS {
            return Ok(());
        }
        if cr == CR_REMOVE_VETOED {
            let end = veto_buf
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(veto_buf.len());
            let name = String::from_utf16_lossy(&veto_buf[..end]);
            bail!("{}", format_veto(veto_type, &name));
        }
    }
    crate::shell_win::eject_drive(&format!("{letter}:"))
}

/// Lock → dismount → allow removal → eject. Never forces a dismount of a
/// volume that is in use: when `FSCTL_LOCK_VOLUME` fails the outcome lists
/// any visible lockers; when no user-space process holds files (common on
/// unelevated USB sticks where `FSCTL_LOCK_VOLUME` returns `ERROR_ACCESS_DENIED`),
/// Windows PnP (`CM_Request_Device_EjectW`) handles safe dismount/eject or
/// reports the kernel veto reason.
pub fn safe_eject(root: &str) -> Result<EjectOutcome> {
    let letter = drive_letter(root)?;
    let Some(vol) = open_volume(letter, GENERIC_READ | GENERIC_WRITE) else {
        // No write access to the volume device (fixed USB disks without
        // elevation): only eject through PnP/Shell when nobody holds files.
        let report = find_volume_lockers(root, Duration::from_secs(8))?;
        if !report.lockers.is_empty() {
            return Ok(EjectOutcome {
                ejected: false,
                message: format!("{letter}: is in use"),
                lockers: Some(report),
            });
        }
        if let Err(e) = pnp_eject_drive(letter) {
            return Ok(EjectOutcome {
                ejected: false,
                message: format!("{letter}: is in use ({e})"),
                lockers: Some(report),
            });
        }
        return Ok(EjectOutcome {
            ejected: true,
            message: format!("{letter}: ejected"),
            lockers: None,
        });
    };
    let mut locked = false;
    for _ in 0..10 {
        if ioctl(&vol, FSCTL_LOCK_VOLUME, &mut [], &mut []).is_some() {
            locked = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    if !locked {
        drop(vol);
        let report = find_volume_lockers(root, Duration::from_secs(8)).ok();
        let has_lockers = report.as_ref().is_some_and(|r| !r.lockers.is_empty());
        if has_lockers {
            return Ok(EjectOutcome {
                ejected: false,
                message: format!("{letter}: is in use"),
                lockers: report,
            });
        }
        // Zero visible lockers while FSCTL_LOCK_VOLUME failed (often unelevated
        // ERROR_ACCESS_DENIED on FAT32/exFAT USB sticks): ask Windows PnP to safely
        // flush & eject (or report the exact system veto).
        return match pnp_eject_drive(letter) {
            Ok(()) => Ok(EjectOutcome {
                ejected: true,
                message: format!("{letter}: is safe to remove"),
                lockers: None,
            }),
            Err(e) => Ok(EjectOutcome {
                ejected: false,
                message: format!("{letter}: is in use ({e})"),
                lockers: report,
            }),
        };
    }
    if ioctl(&vol, FSCTL_DISMOUNT_VOLUME, &mut [], &mut []).is_none() {
        bail!("Could not dismount {letter}:");
    }
    let mut allow = [0u8; 1]; // PREVENT_MEDIA_REMOVAL { PreventMediaRemoval: FALSE }
    let _ = ioctl(&vol, IOCTL_STORAGE_MEDIA_REMOVAL, &mut allow, &mut []);
    let ejected_media = ioctl(&vol, IOCTL_STORAGE_EJECT_MEDIA, &mut [], &mut []).is_some();
    drop(vol);
    if !ejected_media {
        // Fixed-media devices (USB disks): the volume is dismounted; let the
        // Shell request the device eject so Windows shows "Safe to remove".
        crate::shell_win::eject_drive(&format!("{letter}:"))?;
    }
    Ok(EjectOutcome {
        ejected: true,
        message: format!("{letter}: is safe to remove"),
        lockers: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn media_classification_covers_buses_and_types() {
        assert_eq!(classify_media("cdrom", None, None), (Some("cd"), true));
        assert_eq!(
            classify_media("removable", Some(bus::USB), None),
            (Some("usb"), true)
        );
        assert_eq!(
            classify_media("removable", Some(bus::SD), None),
            (Some("sd"), true)
        );
        // External USB disks report DRIVE_FIXED but belong to the removable block.
        assert_eq!(
            classify_media("fixed", Some(bus::USB), Some(true)),
            (Some("hdd"), true)
        );
        assert_eq!(
            classify_media("fixed", Some(bus::USB), Some(false)),
            (Some("ssd"), true)
        );
        assert_eq!(
            classify_media("fixed", Some(bus::USB), None),
            (Some("usb"), true)
        );
        assert_eq!(
            classify_media("fixed", Some(bus::IEEE1394), Some(true)),
            (Some("hdd"), true)
        );
        // Internal disks stay in DRIVES.
        assert_eq!(
            classify_media("fixed", Some(0x11), Some(false)),
            (Some("ssd"), false)
        );
        assert_eq!(
            classify_media("fixed", Some(0xB), Some(true)),
            (Some("hdd"), false)
        );
        assert_eq!(classify_media("remote", None, None), (None, false));
    }

    #[test]
    fn drive_paths_parse_and_match() {
        assert_eq!(drive_letter("e:\\").unwrap(), 'E');
        assert_eq!(drive_letter("F:").unwrap(), 'F');
        assert!(drive_letter("\\\\server\\share").is_err());
        assert!(path_on_drive("\\\\?\\E:\\dir\\a.txt", 'e'));
        assert!(path_on_drive("e:\\", 'E'));
        assert!(!path_on_drive("C:\\x", 'E'));
        assert!(!path_on_drive("\\\\?\\UNC\\srv\\s\\x", 'E'));
        assert_eq!(strip_verbatim("\\\\?\\E:\\a"), "E:\\a");
    }

    #[test]
    fn lockers_group_per_process_and_flag_protected() {
        let names: HashMap<u32, (String, Option<String>)> = [
            (
                10,
                (
                    "notepad.exe".to_string(),
                    Some("C:\\Windows\\notepad.exe".to_string()),
                ),
            ),
            (
                20,
                (
                    "portable.exe".to_string(),
                    Some("E:\\portable.exe".to_string()),
                ),
            ),
            (30, ("csrss.exe".to_string(), None)),
        ]
        .into_iter()
        .collect();
        let hits = vec![
            (10, "E:\\notes.txt".to_string()),
            (10, "e:\\NOTES.txt".to_string()),
            (10, "E:\\a.log".to_string()),
            (30, "E:\\x".to_string()),
        ];
        let rows = group_lockers(&hits, &[20], &names, |_, n| n == "csrss.exe");
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[0].pid, 10);
        assert_eq!(rows[0].file_count, 2);
        assert_eq!(rows[0].files, vec!["E:\\a.log", "E:\\notes.txt"]);
        assert!(!rows[0].protected);
        assert!(rows[1].runs_from_volume && rows[1].files.is_empty());
        assert!(rows[2].protected);
    }

    #[test]
    fn lock_scan_finds_a_file_this_process_holds_open() {
        let dir = std::env::temp_dir().join(format!("owl-lockscan-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("held-open.txt");
        std::fs::write(&path, "x").unwrap();
        let held = std::fs::File::open(&path).unwrap();
        let root = path.to_string_lossy().chars().take(2).collect::<String>();
        let report = find_volume_lockers_inner(&root, Duration::from_secs(20), true)
            .expect("lock scan runs unelevated");
        let me = report
            .lockers
            .iter()
            .find(|l| l.pid == std::process::id())
            .expect("own process listed when include_self");
        assert!(me.protected, "the bridge never offers to end itself");
        assert!(
            me.files
                .iter()
                .any(|f| f.to_ascii_lowercase().ends_with("held-open.txt"))
                || me.file_count > 8,
            "{:?}",
            me.files
        );
        drop(held);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn release_refuses_protected_and_reports_vanished_processes() {
        let me = std::process::id();
        let r = release_lockers(&[me, 4_000_000_000], false).unwrap();
        assert!(
            r.failed
                .iter()
                .any(|(p, why)| *p == me && why.contains("protected"))
        );
        assert!(r.closed.contains(&4_000_000_000));
    }
}
