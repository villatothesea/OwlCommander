//! Read-only system probes for in-pane system modules (decision 0062):
//! hardware telemetry, process list / guarded termination, disk-usage scan.
//!
//! Win32 entry points outside the frozen `windows` feature set are declared
//! locally with `raw-dylib` linking; nothing here touches the STA COM broker
//! or the write dispatcher. Deleting from the disk scanner is done by the UI
//! through `ops.delete` (the dispatcher), never by this module.

#![allow(unsafe_code)]

use crate::fs_provider::{format_bytes, local_path_string, normalize_local_path};
use anyhow::{Context as _, Result, bail};
use serde_json::{Value, json};
use std::collections::{HashMap, VecDeque};
use std::ffi::c_void;
use std::fs;
use std::os::windows::fs::MetadataExt as _;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant};

// --- Raw Win32 FFI ---------------------------------------------------------

type RawHandle = isize;

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct FileTime {
    low: u32,
    high: u32,
}

impl FileTime {
    fn ticks(self) -> u64 {
        (u64::from(self.high) << 32) | u64::from(self.low)
    }
}

#[repr(C)]
struct MemoryStatusEx {
    length: u32,
    memory_load: u32,
    total_phys: u64,
    avail_phys: u64,
    total_page_file: u64,
    avail_page_file: u64,
    total_virtual: u64,
    avail_virtual: u64,
    avail_extended_virtual: u64,
}

#[repr(C)]
struct ProcessEntry32W {
    size: u32,
    usage: u32,
    pid: u32,
    default_heap_id: usize,
    module_id: u32,
    threads: u32,
    parent_pid: u32,
    pri_class_base: i32,
    flags: u32,
    exe_file: [u16; 260],
}

#[repr(C)]
#[derive(Default)]
struct ProcessMemoryCounters {
    cb: u32,
    page_fault_count: u32,
    peak_working_set_size: usize,
    working_set_size: usize,
    quota_peak_paged_pool_usage: usize,
    quota_paged_pool_usage: usize,
    quota_peak_non_paged_pool_usage: usize,
    quota_non_paged_pool_usage: usize,
    pagefile_usage: usize,
    peak_pagefile_usage: usize,
    /// `PROCESS_MEMORY_COUNTERS_EX::PrivateUsage` (only with `cb = 80`).
    private_usage: usize,
}

/// `cb` of the classic `PROCESS_MEMORY_COUNTERS` (no `PrivateUsage`).
const PMC_BASE_SIZE: u32 = 72;

/// `MIB_IF_ROW2` (netioapi.h); field order verified against windows-0.61.3.
#[repr(C)]
struct MibIfRow2 {
    interface_luid: u64,
    interface_index: u32,
    interface_guid: [u32; 4],
    alias: [u16; 257],
    description: [u16; 257],
    physical_address_length: u32,
    physical_address: [u8; 32],
    permanent_physical_address: [u8; 32],
    mtu: u32,
    if_type: u32,
    tunnel_type: u32,
    media_type: u32,
    physical_medium_type: u32,
    access_type: u32,
    direction_type: u32,
    status_flags: u8,
    oper_status: u32,
    admin_status: u32,
    media_connect_state: u32,
    network_guid: [u32; 4],
    connection_type: u32,
    transmit_link_speed: u64,
    receive_link_speed: u64,
    in_octets: u64,
    in_ucast_pkts: u64,
    in_nucast_pkts: u64,
    in_discards: u64,
    in_errors: u64,
    in_unknown_protos: u64,
    in_ucast_octets: u64,
    in_multicast_octets: u64,
    in_broadcast_octets: u64,
    out_octets: u64,
    out_ucast_pkts: u64,
    out_nucast_pkts: u64,
    out_discards: u64,
    out_errors: u64,
    out_ucast_octets: u64,
    out_multicast_octets: u64,
    out_broadcast_octets: u64,
    out_qlen: u64,
}

#[repr(C)]
struct MibIfTable2 {
    num_entries: u32,
    table: [MibIfRow2; 1],
}

/// `DISK_PERFORMANCE` (winioctl.h).
#[repr(C)]
#[derive(Default)]
struct DiskPerformance {
    bytes_read: i64,
    bytes_written: i64,
    read_time: i64,
    write_time: i64,
    idle_time: i64,
    read_count: u32,
    write_count: u32,
    queue_depth: u32,
    split_count: u32,
    query_time: i64,
    storage_device_number: u32,
    storage_manager_name: [u16; 8],
}

#[link(name = "kernel32", kind = "raw-dylib")]
unsafe extern "system" {
    fn GetSystemTimes(idle: *mut FileTime, kernel: *mut FileTime, user: *mut FileTime) -> i32;
    fn GlobalMemoryStatusEx(buf: *mut MemoryStatusEx) -> i32;
    fn CreateToolhelp32Snapshot(flags: u32, pid: u32) -> RawHandle;
    fn Process32FirstW(snap: RawHandle, entry: *mut ProcessEntry32W) -> i32;
    fn Process32NextW(snap: RawHandle, entry: *mut ProcessEntry32W) -> i32;
    fn OpenProcess(access: u32, inherit: i32, pid: u32) -> RawHandle;
    fn CloseHandle(h: RawHandle) -> i32;
    fn QueryFullProcessImageNameW(h: RawHandle, flags: u32, buf: *mut u16, len: *mut u32) -> i32;
    fn GetProcessTimes(
        h: RawHandle,
        creation: *mut FileTime,
        exit: *mut FileTime,
        kernel: *mut FileTime,
        user: *mut FileTime,
    ) -> i32;
    fn TerminateProcess(h: RawHandle, code: u32) -> i32;
    fn K32GetProcessMemoryInfo(h: RawHandle, pmc: *mut ProcessMemoryCounters, cb: u32) -> i32;
    fn GetDiskFreeSpaceW(
        root: *const u16,
        sectors_per_cluster: *mut u32,
        bytes_per_sector: *mut u32,
        free_clusters: *mut u32,
        total_clusters: *mut u32,
    ) -> i32;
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
}

#[link(name = "iphlpapi", kind = "raw-dylib")]
unsafe extern "system" {
    fn GetIfTable2(table: *mut *mut MibIfTable2) -> u32;
    fn FreeMibTable(memory: *mut c_void);
}

const TH32CS_SNAPPROCESS: u32 = 0x2;
const PROCESS_TERMINATE: u32 = 0x0001;
const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
const INVALID_HANDLE: RawHandle = -1;
const IOCTL_DISK_PERFORMANCE: u32 = 0x0007_0020;
const FILE_SHARE_READ_WRITE: u32 = 0x3;
const OPEN_EXISTING: u32 = 3;
const IF_TYPE_SOFTWARE_LOOPBACK: u32 = 24;
const IF_OPER_STATUS_UP: u32 = 1;

/// Owned raw handle, closed on drop.
struct Owned(RawHandle);

impl Owned {
    fn open(access: u32, pid: u32) -> Option<Self> {
        let h = unsafe { OpenProcess(access, 0, pid) };
        (h != 0 && h != INVALID_HANDLE).then_some(Self(h))
    }
}

impl Drop for Owned {
    fn drop(&mut self) {
        unsafe {
            CloseHandle(self.0);
        }
    }
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn logical_cpus() -> u64 {
    std::thread::available_parallelism()
        .map(|n| n.get() as u64)
        .unwrap_or(1)
}

// --- Telemetry -------------------------------------------------------------

#[derive(Clone, Copy, Default)]
struct CounterSample {
    at: Option<Instant>,
    cpu_idle: u64,
    cpu_total: u64,
    disk_read: Option<u64>,
    disk_write: Option<u64>,
    net_rx: u64,
    net_tx: u64,
}

fn cpu_times() -> Option<(u64, u64)> {
    let (mut idle, mut kernel, mut user) = Default::default();
    let ok = unsafe { GetSystemTimes(&mut idle, &mut kernel, &mut user) } != 0;
    // Kernel time includes idle time.
    ok.then(|| {
        (
            FileTime::ticks(idle),
            FileTime::ticks(kernel) + FileTime::ticks(user),
        )
    })
}

/// `(used, total)` physical memory in bytes.
pub fn memory_bytes() -> Option<(u64, u64)> {
    let mut m = MemoryStatusEx {
        length: std::mem::size_of::<MemoryStatusEx>() as u32,
        memory_load: 0,
        total_phys: 0,
        avail_phys: 0,
        total_page_file: 0,
        avail_page_file: 0,
        total_virtual: 0,
        avail_virtual: 0,
        avail_extended_virtual: 0,
    };
    let ok = unsafe { GlobalMemoryStatusEx(&mut m) } != 0;
    ok.then(|| (m.total_phys.saturating_sub(m.avail_phys), m.total_phys))
}

/// Sum of `(bytes read, bytes written)` over physical drives exposing
/// performance counters, or `None` when none do.
fn disk_counters() -> Option<(u64, u64)> {
    let mut read = 0u64;
    let mut written = 0u64;
    let mut any = false;
    for n in 0..16 {
        let name = wide(&format!("\\\\.\\PhysicalDrive{n}"));
        let h = unsafe {
            CreateFileW(
                name.as_ptr(),
                0,
                FILE_SHARE_READ_WRITE,
                std::ptr::null_mut(),
                OPEN_EXISTING,
                0,
                0,
            )
        };
        if h == INVALID_HANDLE || h == 0 {
            continue;
        }
        let h = Owned(h);
        let mut perf = DiskPerformance::default();
        let mut ret = 0u32;
        let ok = unsafe {
            DeviceIoControl(
                h.0,
                IOCTL_DISK_PERFORMANCE,
                std::ptr::null_mut(),
                0,
                (&raw mut perf).cast(),
                std::mem::size_of::<DiskPerformance>() as u32,
                &mut ret,
                std::ptr::null_mut(),
            )
        } != 0;
        if ok {
            any = true;
            read = read.saturating_add(perf.bytes_read.max(0) as u64);
            written = written.saturating_add(perf.bytes_written.max(0) as u64);
        }
    }
    any.then_some((read, written))
}

/// `(rx, tx)` octets over up, hardware, non-filter, non-loopback interfaces.
fn net_counters() -> (u64, u64) {
    let mut table: *mut MibIfTable2 = std::ptr::null_mut();
    if unsafe { GetIfTable2(&mut table) } != 0 || table.is_null() {
        return (0, 0);
    }
    let (mut rx, mut tx) = (0u64, 0u64);
    unsafe {
        let n = (*table).num_entries as usize;
        let rows = std::ptr::addr_of!((*table).table).cast::<MibIfRow2>();
        for i in 0..n {
            let row = &*rows.add(i);
            let hardware = row.status_flags & 0x1 != 0;
            let filter = row.status_flags & 0x2 != 0;
            if hardware
                && !filter
                && row.if_type != IF_TYPE_SOFTWARE_LOOPBACK
                && row.oper_status == IF_OPER_STATUS_UP
            {
                rx = rx.saturating_add(row.in_octets);
                tx = tx.saturating_add(row.out_octets);
            }
        }
        FreeMibTable(table.cast());
    }
    (rx, tx)
}

fn take_counters() -> CounterSample {
    let (cpu_idle, cpu_total) = cpu_times().unwrap_or((0, 0));
    let disk = disk_counters();
    let (net_rx, net_tx) = net_counters();
    CounterSample {
        at: Some(Instant::now()),
        cpu_idle,
        cpu_total,
        disk_read: disk.map(|d| d.0),
        disk_write: disk.map(|d| d.1),
        net_rx,
        net_tx,
    }
}

/// Rate between two cumulative counters, in units per second.
pub fn rate_per_sec(prev: u64, cur: u64, secs: f64) -> u64 {
    if secs <= 0.0 {
        return 0;
    }
    (cur.saturating_sub(prev) as f64 / secs).round() as u64
}

/// CPU busy percent from idle/total deltas, clamped to `0..=100`.
pub fn cpu_percent(prev_idle: u64, prev_total: u64, idle: u64, total: u64) -> f64 {
    let dt = total.saturating_sub(prev_total);
    if dt == 0 {
        return 0.0;
    }
    let di = idle.saturating_sub(prev_idle).min(dt);
    (((dt - di) as f64 / dt as f64) * 1000.0).round() / 10.0
}

#[derive(Default)]
struct ProcSample {
    at: Option<Instant>,
    times: ProcTimes,
}

/// Bridge-owned sampler keeping the previous counters for rate math.
#[derive(Default)]
pub struct SysMonitor {
    last: Mutex<CounterSample>,
    procs: Mutex<ProcSample>,
}

impl SysMonitor {
    pub fn new() -> Self {
        Self::default()
    }

    /// `sys.telemetry` snapshot (rates since the previous call).
    /// Non-blocking first frame (BE-03): records baseline counters and returns
    /// immediately with `"sampled": false` instead of sleeping 150ms.
    pub fn telemetry(&self) -> Value {
        let cur = take_counters();
        let mut last = self.last.lock().unwrap_or_else(|p| p.into_inner());
        let fresh_baseline = last
            .at
            .is_none_or(|t| t.elapsed() > Duration::from_secs(60));
        let prev = *last;
        *last = cur;
        drop(last);

        let (mem_used, mem_total) = memory_bytes().unwrap_or((0, 0));
        let mem_pct = if mem_total == 0 {
            0.0
        } else {
            ((mem_used as f64 / mem_total as f64) * 1000.0).round() / 10.0
        };
        if fresh_baseline {
            return json!({
                "sampled": false,
                "cpuPercent": 0.0,
                "cpuCount": logical_cpus(),
                "memUsedBytes": mem_used,
                "memTotalBytes": mem_total,
                "memPercent": mem_pct,
                "diskReadBps": Value::Null,
                "diskWriteBps": Value::Null,
                "netRxBps": 0u64,
                "netTxBps": 0u64,
                "sampleMs": 0u64,
            });
        }
        let secs = prev
            .at
            .zip(cur.at)
            .map(|(a, b)| b.duration_since(a).as_secs_f64())
            .unwrap_or(0.0);
        let disk_read = prev
            .disk_read
            .zip(cur.disk_read)
            .map(|(a, b)| rate_per_sec(a, b, secs));
        let disk_write = prev
            .disk_write
            .zip(cur.disk_write)
            .map(|(a, b)| rate_per_sec(a, b, secs));
        json!({
            "sampled": true,
            "cpuPercent": cpu_percent(prev.cpu_idle, prev.cpu_total, cur.cpu_idle, cur.cpu_total),
            "cpuCount": logical_cpus(),
            "memUsedBytes": mem_used,
            "memTotalBytes": mem_total,
            "memPercent": mem_pct,
            "diskReadBps": disk_read,
            "diskWriteBps": disk_write,
            "netRxBps": rate_per_sec(prev.net_rx, cur.net_rx, secs),
            "netTxBps": rate_per_sec(prev.net_tx, cur.net_tx, secs),
            "sampleMs": (secs * 1000.0).round() as u64,
        })
    }

    /// `sys.processes`: live processes with CPU % since the previous call.
    pub fn processes(&self) -> Result<Value> {
        let mut prev = self.procs.lock().unwrap_or_else(|p| p.into_inner());
        // No priming sleep: the first call (or one after a long pause)
        // answers at once with CPU 0 and `cpuSampled: false`; the UI asks
        // again shortly for real CPU % deltas.
        let sampled = prev
            .at
            .is_some_and(|t| t.elapsed() <= Duration::from_secs(60));
        if !sampled {
            prev.times.clear();
        }
        let (mut list, times) = snapshot_processes()?;
        let now = Instant::now();
        let wall_ticks = prev
            .at
            .map(|t| now.duration_since(t).as_nanos() as f64 / 100.0)
            .unwrap_or(0.0);
        let cpus = logical_cpus() as f64;
        for p in &mut list {
            if let (Some((created, ticks)), Some((pc, pt))) =
                (times.get(&p.pid), prev.times.get(&p.pid))
                && created == pc
                && wall_ticks > 0.0
            {
                let pct = ticks.saturating_sub(*pt) as f64 / wall_ticks / cpus * 100.0;
                p.cpu_percent = (pct.clamp(0.0, 100.0) * 10.0).round() / 10.0;
            }
        }
        *prev = ProcSample {
            at: Some(now),
            times,
        };
        drop(prev);
        list.sort_by(|a, b| {
            b.cpu_percent
                .total_cmp(&a.cpu_percent)
                .then(b.working_set.cmp(&a.working_set))
        });
        let total = memory_bytes().map(|m| m.1).unwrap_or(0);
        Ok(json!({
            "processes": list.iter().map(ProcessInfo::to_json).collect::<Vec<_>>(),
            "cpuCount": logical_cpus(),
            "memTotalBytes": total,
            "cpuSampled": sampled,
        }))
    }
}

// --- Processes -------------------------------------------------------------

#[derive(Clone, Debug)]
pub struct ProcessInfo {
    pub pid: u32,
    pub parent_pid: u32,
    pub name: String,
    pub exe_path: Option<String>,
    pub threads: u32,
    pub working_set: u64,
    /// Commit charge (`PrivateUsage`); `None` when unavailable.
    pub private_bytes: Option<u64>,
    /// Creation time as FILETIME ticks (100 ns since 1601), 0 if unknown.
    pub created_ticks: u64,
    pub cpu_percent: f64,
    pub accessible: bool,
}

/// FILETIME ticks → Unix milliseconds (0 stays 0).
pub fn filetime_to_unix_ms(ticks: u64) -> u64 {
    const EPOCH_DIFF_TICKS: u64 = 116_444_736_000_000_000;
    ticks.saturating_sub(EPOCH_DIFF_TICKS) / 10_000
}

impl ProcessInfo {
    fn to_json(&self) -> Value {
        json!({
            "pid": self.pid,
            "ppid": self.parent_pid,
            "name": self.name,
            "exePath": self.exe_path,
            "exeDir": self.exe_path.as_deref().and_then(|p| Path::new(p).parent()).map(local_path_string),
            "threads": self.threads,
            "workingSetBytes": self.working_set,
            "workingSetLabel": format_bytes(self.working_set),
            "privateBytes": self.private_bytes,
            "createdTicks": self.created_ticks,
            "startedMs": if self.created_ticks == 0 { Value::Null } else { json!(filetime_to_unix_ms(self.created_ticks)) },
            "cpuPercent": self.cpu_percent,
            "accessible": self.accessible,
            "critical": is_critical_process(self.pid, &self.name),
        })
    }
}

fn process_image_path(h: &Owned) -> Option<String> {
    let mut buf = [0u16; 1024];
    let mut len = buf.len() as u32;
    let ok = unsafe { QueryFullProcessImageNameW(h.0, 0, buf.as_mut_ptr(), &mut len) } != 0;
    ok.then(|| String::from_utf16_lossy(&buf[..len as usize]))
}

/// Enumerate processes; also returns `pid -> (creation ticks, cpu ticks)`.
/// `pid -> (creation ticks, cpu ticks)` used for CPU % deltas.
type ProcTimes = HashMap<u32, (u64, u64)>;

pub(crate) fn snapshot_processes() -> Result<(Vec<ProcessInfo>, ProcTimes)> {
    let snap = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    if snap == INVALID_HANDLE || snap == 0 {
        bail!("CreateToolhelp32Snapshot failed");
    }
    let snap = Owned(snap);
    let mut entry = ProcessEntry32W {
        size: std::mem::size_of::<ProcessEntry32W>() as u32,
        usage: 0,
        pid: 0,
        default_heap_id: 0,
        module_id: 0,
        threads: 0,
        parent_pid: 0,
        pri_class_base: 0,
        flags: 0,
        exe_file: [0; 260],
    };
    let mut out = Vec::new();
    let mut times = HashMap::new();
    let mut ok = unsafe { Process32FirstW(snap.0, &mut entry) } != 0;
    while ok {
        let end = entry.exe_file.iter().position(|c| *c == 0).unwrap_or(260);
        let name = String::from_utf16_lossy(&entry.exe_file[..end]);
        let mut info = ProcessInfo {
            pid: entry.pid,
            parent_pid: entry.parent_pid,
            name,
            exe_path: None,
            threads: entry.threads,
            working_set: 0,
            private_bytes: None,
            created_ticks: 0,
            cpu_percent: 0.0,
            accessible: false,
        };
        if entry.pid != 0
            && let Some(h) = Owned::open(PROCESS_QUERY_LIMITED_INFORMATION, entry.pid)
        {
            info.accessible = true;
            info.exe_path = process_image_path(&h);
            let mut pmc = ProcessMemoryCounters {
                cb: std::mem::size_of::<ProcessMemoryCounters>() as u32,
                ..Default::default()
            };
            if unsafe { K32GetProcessMemoryInfo(h.0, &mut pmc, pmc.cb) } != 0 {
                info.working_set = pmc.working_set_size as u64;
                info.private_bytes = Some(pmc.private_usage as u64);
            } else {
                // Older layout: no PrivateUsage.
                pmc.cb = PMC_BASE_SIZE;
                if unsafe { K32GetProcessMemoryInfo(h.0, &mut pmc, PMC_BASE_SIZE) } != 0 {
                    info.working_set = pmc.working_set_size as u64;
                }
            }
            let (mut c, mut e, mut k, mut u) = Default::default();
            if unsafe { GetProcessTimes(h.0, &mut c, &mut e, &mut k, &mut u) } != 0 {
                info.created_ticks = FileTime::ticks(c);
                times.insert(
                    entry.pid,
                    (FileTime::ticks(c), FileTime::ticks(k) + FileTime::ticks(u)),
                );
            }
        }
        out.push(info);
        ok = unsafe { Process32NextW(snap.0, &mut entry) } != 0;
    }
    Ok((out, times))
}

const CRITICAL_IMAGES: &[&str] = &[
    "system",
    "system idle process",
    "secure system",
    "registry",
    "memory compression",
    "smss.exe",
    "csrss.exe",
    "wininit.exe",
    "winlogon.exe",
    "services.exe",
    "lsass.exe",
    "lsaiso.exe",
    "fontdrvhost.exe",
    "dwm.exe",
];

/// Processes that must never be ended from the UI.
pub fn is_critical_process(pid: u32, name: &str) -> bool {
    pid == 0
        || pid == 4
        || pid == std::process::id()
        || CRITICAL_IMAGES.contains(&name.to_ascii_lowercase().as_str())
}

/// Terminate `pid` after the guards of decision 0062 §2.
pub fn kill_process(pid: u32, expected_name: Option<&str>, confirmed: bool) -> Result<String> {
    if !confirmed {
        bail!("Ending a process requires confirmation");
    }
    let (list, _) = snapshot_processes()?;
    let Some(proc_info) = list.iter().find(|p| p.pid == pid) else {
        bail!("Process {pid} is no longer running");
    };
    if is_critical_process(pid, &proc_info.name) {
        bail!(
            "Refusing to end protected process {} ({pid})",
            proc_info.name
        );
    }
    if let Some(expected) = expected_name
        && !expected.eq_ignore_ascii_case(&proc_info.name)
    {
        bail!(
            "PID {pid} now belongs to {} (expected {expected}); refusing",
            proc_info.name
        );
    }
    let h = Owned::open(PROCESS_TERMINATE, pid)
        .with_context(|| format!("Access denied opening {} ({pid})", proc_info.name))?;
    if unsafe { TerminateProcess(h.0, 1) } == 0 {
        bail!("TerminateProcess failed for {} ({pid})", proc_info.name);
    }
    Ok(proc_info.name.clone())
}

/// Termination order for `sys.kill_process { tree: true }` (decision 0064 §4).
#[derive(Debug, Default, PartialEq)]
pub struct KillPlan {
    /// Deepest descendants first, the target last.
    pub order: Vec<(u32, String)>,
    /// Protected descendants (and their subtrees) that are left running.
    pub skipped: Vec<(u32, String, &'static str)>,
}

/// `child` is a genuine child of `parent` (not a recycled-PID artefact).
fn valid_child_link(parent: &ProcessInfo, child: &ProcessInfo) -> bool {
    child.parent_pid == parent.pid
        && child.pid != parent.pid
        && child.parent_pid != 0
        && (parent.created_ticks == 0
            || child.created_ticks == 0
            || parent.created_ticks <= child.created_ticks)
}

/// PIDs of `pid`'s ancestor chain (stale-PPID and cycle guarded).
pub fn ancestor_pids(list: &[ProcessInfo], pid: u32) -> Vec<u32> {
    let by_pid: HashMap<u32, &ProcessInfo> = list.iter().map(|p| (p.pid, p)).collect();
    let mut out = Vec::new();
    let mut cur = by_pid.get(&pid).copied();
    while let Some(c) = cur {
        let Some(parent) = by_pid.get(&c.parent_pid).copied() else {
            break;
        };
        if !valid_child_link(parent, c) || parent.pid == pid || out.contains(&parent.pid) {
            break;
        }
        out.push(parent.pid);
        cur = Some(parent);
    }
    out
}

/// Plan an "End Process Tree" against a snapshot. Refuses outright when
/// the target is critical, this bridge, or one of the bridge's ancestors
/// (ending it would kill the host app).
pub fn plan_kill_tree(list: &[ProcessInfo], target: u32, self_pid: u32) -> Result<KillPlan> {
    let Some(t) = list.iter().find(|p| p.pid == target) else {
        bail!("Process {target} is no longer running");
    };
    let ancestors = ancestor_pids(list, self_pid);
    let protected = |p: &ProcessInfo| -> Option<&'static str> {
        if p.pid == self_pid {
            Some("OwlCommander itself")
        } else if ancestors.contains(&p.pid) {
            Some("hosts OwlCommander")
        } else if is_critical_process(p.pid, &p.name) {
            Some("protected system process")
        } else {
            None
        }
    };
    if let Some(why) = protected(t) {
        bail!("Refusing to end {} ({target}): {why}", t.name);
    }
    let mut plan = KillPlan::default();
    let mut visited = vec![target];
    // Iterative post-order DFS: children before parents.
    let mut stack: Vec<(&ProcessInfo, bool)> = vec![(t, false)];
    while let Some((p, expanded)) = stack.pop() {
        if expanded {
            plan.order.push((p.pid, p.name.clone()));
            continue;
        }
        stack.push((p, true));
        for c in list.iter().filter(|c| valid_child_link(p, c)) {
            if visited.contains(&c.pid) {
                continue;
            }
            visited.push(c.pid);
            if let Some(why) = protected(c) {
                plan.skipped.push((c.pid, c.name.clone(), why));
                continue;
            }
            stack.push((c, false));
        }
    }
    Ok(plan)
}

/// End `pid` and its descendants (deepest first) after the 0064 guards.
pub fn kill_process_tree(pid: u32, expected_name: Option<&str>, confirmed: bool) -> Result<Value> {
    if !confirmed {
        bail!("Ending a process tree requires confirmation");
    }
    let Some(expected) = expected_name.filter(|n| !n.is_empty()) else {
        bail!("Ending a process tree requires the expected process name");
    };
    let (list, _) = snapshot_processes()?;
    if let Some(p) = list.iter().find(|p| p.pid == pid)
        && !expected.eq_ignore_ascii_case(&p.name)
    {
        bail!(
            "PID {pid} now belongs to {} (expected {expected}); refusing",
            p.name
        );
    }
    let plan = plan_kill_tree(&list, pid, std::process::id())?;
    let mut killed = Vec::new();
    let mut failed = Vec::new();
    for (p, name) in &plan.order {
        let ok = Owned::open(PROCESS_TERMINATE, *p)
            .map(|h| unsafe { TerminateProcess(h.0, 1) } != 0)
            .unwrap_or(false);
        if ok {
            killed.push(json!({ "pid": p, "name": name }));
        } else {
            failed.push(json!({ "pid": p, "name": name }));
        }
    }
    if killed.is_empty() {
        bail!("Could not end {expected} ({pid}): access denied");
    }
    Ok(json!({
        "killed": killed,
        "skipped": plan.skipped.iter().map(|(p, n, why)| json!({ "pid": p, "name": n, "reason": why })).collect::<Vec<_>>(),
        "failed": failed,
    }))
}

// --- Disk scanner ----------------------------------------------------------

/// Largest files kept as individual treemap leaves per directory.
const FILES_PER_DIR: usize = 24;

#[derive(Clone, Debug)]
struct ScanNode {
    name: String,
    parent: u32,
    is_dir: bool,
    /// Own bytes: file size, or folded small files for a directory.
    own: u64,
    /// Estimated allocation of `own` (cluster-rounded).
    own_alloc: u64,
    folded_files: u64,
    total: u64,
    total_alloc: u64,
    files: u64,
    dirs: u64,
}

#[derive(Clone, Debug)]
pub struct DiskScanOptions {
    pub max_depth: usize,
    pub max_children: usize,
}

impl Default for DiskScanOptions {
    fn default() -> Self {
        Self {
            max_depth: 4,
            max_children: 40,
        }
    }
}

struct ScanQueue {
    jobs: VecDeque<(PathBuf, u32)>,
    active: usize,
}

/// Scan `root` and return the nested size breakdown (decision 0062 §3).
///
/// `progress` receives `{files, dirs, bytes, elapsedMs, current}` about four
/// times per second on the calling thread. On cancellation the partial tree
/// is returned with `"cancelled": true`.
/// One directory entry from [`list_dir`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DirItem {
    pub name: String,
    pub is_dir: bool,
    pub reparse: bool,
    pub size: u64,
    /// Clusters on disk when the OS reported them, else `None`.
    pub alloc: Option<u64>,
}

/// List a directory. `std::fs::read_dir` (FindFirstFileExW) measured
/// faster here than a `GetFileInformationByHandleEx` batch (128 vs 184 us per
/// directory on C:\Windows, ADR 0069): the cost is the per-directory open
/// in the OS, not the per-entry call.
pub fn list_dir(dir: &Path) -> std::io::Result<Vec<DirItem>> {
    list_dir_std(dir)
}

fn list_dir_std(dir: &Path) -> std::io::Result<Vec<DirItem>> {
    let mut out = Vec::new();
    for ent in fs::read_dir(dir)?.flatten() {
        let Ok(meta) = ent.metadata() else { continue };
        let attrs = meta.file_attributes();
        out.push(DirItem {
            name: ent.file_name().to_string_lossy().into_owned(),
            is_dir: attrs & 0x10 != 0,
            reparse: attrs & 0x400 != 0,
            size: meta.len(),
            alloc: None,
        });
    }
    Ok(out)
}

/// Directory-walk worker threads. The walk is bound by per-directory
/// syscall latency, not CPU, so it runs more threads than cores
/// (`OWL_WALK_THREADS` overrides; ADR 0069 measurements).
pub fn walk_threads() -> usize {
    if let Some(n) = std::env::var("OWL_WALK_THREADS")
        .ok()
        .and_then(|v| v.parse::<usize>().ok())
    {
        return n.clamp(1, 128);
    }
    std::thread::available_parallelism()
        .map(|n| (n.get() * 2).clamp(4, 32))
        .unwrap_or(8)
}

pub fn disk_scan(
    root: &str,
    opts: &DiskScanOptions,
    cancel: &AtomicBool,
    progress: &dyn Fn(Value),
) -> Result<Value> {
    let started = Instant::now();
    let root_path = normalize_local_path(root);
    fs::read_dir(&root_path).with_context(|| format!("Cannot read {}", root_path.display()))?;
    let root_str = local_path_string(&root_path);
    let nodes = Mutex::new(vec![ScanNode {
        name: root_str.clone(),
        parent: u32::MAX,
        is_dir: true,
        own: 0,
        own_alloc: 0,
        folded_files: 0,
        total: 0,
        total_alloc: 0,
        files: 0,
        dirs: 0,
    }]);
    let cluster = cluster_size(&root_str);
    let queue = Mutex::new(ScanQueue {
        jobs: VecDeque::from([(root_path.clone(), 0u32)]),
        active: 0,
    });
    let cv = std::sync::Condvar::new();
    let files_seen = AtomicU64::new(0);
    let dirs_seen = AtomicU64::new(0);
    let bytes_seen = AtomicU64::new(0);
    let denied = AtomicU64::new(0);
    let current = Mutex::new(String::new());
    let threads = walk_threads();

    std::thread::scope(|s| {
        for _ in 0..threads {
            s.spawn(|| {
                loop {
                    let job = {
                        let mut q = queue.lock().unwrap_or_else(|p| p.into_inner());
                        loop {
                            if cancel.load(Ordering::Relaxed) {
                                q.jobs.clear();
                                cv.notify_all();
                                break None;
                            }
                            if let Some(j) = q.jobs.pop_front() {
                                q.active += 1;
                                break Some(j);
                            }
                            if q.active == 0 {
                                cv.notify_all();
                                break None;
                            }
                            q = cv
                                .wait_timeout(q, Duration::from_millis(50))
                                .map(|(g, _)| g)
                                .unwrap_or_else(|p| p.into_inner().0);
                        }
                    };
                    let Some((dir, dir_idx)) = job else { break };
                    let mut files: Vec<(String, u64, u64)> = Vec::new();
                    let mut subdirs: Vec<String> = Vec::new();
                    match list_dir(&dir) {
                        Ok(items) => {
                            for it in items {
                                if it.is_dir {
                                    // Directory; never follow reparse points.
                                    if !it.reparse {
                                        subdirs.push(it.name);
                                    }
                                } else {
                                    let alloc =
                                        it.alloc.unwrap_or_else(|| round_up(it.size, cluster));
                                    files.push((it.name, it.size, alloc));
                                }
                            }
                        }
                        Err(_) => {
                            denied.fetch_add(1, Ordering::Relaxed);
                        }
                    }
                    files.sort_by_key(|f| std::cmp::Reverse(f.1));
                    let file_bytes: u64 = files.iter().map(|f| f.1).sum();
                    files_seen.fetch_add(files.len() as u64, Ordering::Relaxed);
                    dirs_seen.fetch_add(subdirs.len() as u64, Ordering::Relaxed);
                    bytes_seen.fetch_add(file_bytes, Ordering::Relaxed);
                    let mut jobs = Vec::with_capacity(subdirs.len());
                    {
                        let mut n = nodes.lock().unwrap_or_else(|p| p.into_inner());
                        let folded: u64 = files.iter().skip(FILES_PER_DIR).map(|f| f.1).sum();
                        let folded_alloc: u64 = files.iter().skip(FILES_PER_DIR).map(|f| f.2).sum();
                        let folded_count = files.len().saturating_sub(FILES_PER_DIR) as u64;
                        {
                            let d = &mut n[dir_idx as usize];
                            d.own = folded;
                            d.own_alloc = folded_alloc;
                            d.folded_files = folded_count;
                            d.files = files.len() as u64;
                            d.dirs = subdirs.len() as u64;
                        }
                        for (name, size, alloc) in files.into_iter().take(FILES_PER_DIR) {
                            n.push(ScanNode {
                                name,
                                parent: dir_idx,
                                is_dir: false,
                                own: size,
                                own_alloc: alloc,
                                folded_files: 0,
                                total: 0,
                                total_alloc: 0,
                                files: 0,
                                dirs: 0,
                            });
                        }
                        for name in subdirs {
                            let idx = n.len() as u32;
                            jobs.push((dir.join(&name), idx));
                            n.push(ScanNode {
                                name,
                                parent: dir_idx,
                                is_dir: true,
                                own: 0,
                                own_alloc: 0,
                                folded_files: 0,
                                total: 0,
                                total_alloc: 0,
                                files: 0,
                                dirs: 0,
                            });
                        }
                    }
                    if let Ok(mut c) = current.lock() {
                        *c = local_path_string(&dir);
                    }
                    let mut q = queue.lock().unwrap_or_else(|p| p.into_inner());
                    q.jobs.extend(jobs);
                    q.active -= 1;
                    cv.notify_all();
                }
            });
        }
        loop {
            let done = {
                let q = queue.lock().unwrap_or_else(|p| p.into_inner());
                (q.jobs.is_empty() && q.active == 0) || cancel.load(Ordering::Relaxed)
            };
            if done {
                break;
            }
            progress(json!({
                "files": files_seen.load(Ordering::Relaxed),
                "dirs": dirs_seen.load(Ordering::Relaxed),
                "bytes": bytes_seen.load(Ordering::Relaxed),
                "skipped": denied.load(Ordering::Relaxed),
                "elapsedMs": started.elapsed().as_millis() as u64,
                "current": current.lock().map(|c| c.clone()).unwrap_or_default(),
                "method": "fast-scan",
            }));
            // Check for completion every 20 ms, report every 250 ms: small
            // trees used to pay up to 250 ms of idle time (ADR 0069).
            let tick = Instant::now();
            while tick.elapsed() < Duration::from_millis(250) {
                std::thread::sleep(Duration::from_millis(20));
                let q = queue.lock().unwrap_or_else(|p| p.into_inner());
                if (q.jobs.is_empty() && q.active == 0) || cancel.load(Ordering::Relaxed) {
                    break;
                }
            }
        }
    });

    let t_build = Instant::now();
    let mut nodes = nodes.into_inner().unwrap_or_else(|p| p.into_inner());
    // Children always follow their parent, so a reverse pass totals subtrees.
    for i in (0..nodes.len()).rev() {
        let n = &mut nodes[i];
        n.total += n.own;
        n.total_alloc += n.own_alloc;
        let (total, total_alloc, files, dirs, parent) =
            (n.total, n.total_alloc, n.files, n.dirs, n.parent);
        if parent != u32::MAX {
            let p = &mut nodes[parent as usize];
            p.total += total;
            p.total_alloc += total_alloc;
            if nodes[i].is_dir {
                let p = &mut nodes[parent as usize];
                p.files += files;
                p.dirs += dirs;
            }
        }
    }
    let mut children: Vec<Vec<u32>> = vec![Vec::new(); nodes.len()];
    for (i, n) in nodes.iter().enumerate().skip(1) {
        children[n.parent as usize].push(i as u32);
    }
    let tree = build_tree(&nodes, &children, 0, &root_str, 0, opts);
    let tree_build_ms = t_build.elapsed().as_millis() as u64;
    progress(json!({
        "files": files_seen.load(Ordering::Relaxed),
        "dirs": dirs_seen.load(Ordering::Relaxed),
        "bytes": bytes_seen.load(Ordering::Relaxed),
        "elapsedMs": started.elapsed().as_millis() as u64,
        "current": root_str,
        "done": true,
        "method": "fast-scan",
    }));
    let denied = denied.load(Ordering::Relaxed);
    Ok(json!({
        "root": root_str,
        "totalBytes": nodes[0].total,
        "files": nodes[0].files,
        "dirs": nodes[0].dirs,
        "deniedDirs": denied,
        "elapsedMs": started.elapsed().as_millis() as u64,
        "cancelled": cancel.load(Ordering::Relaxed),
        "method": "fast-scan",
        "logicalBytes": nodes[0].total,
        "allocatedBytes": nodes[0].total_alloc,
        "allocatedEstimated": true,
        "timings": { "treeBuildMs": tree_build_ms },
        "totalFiles": nodes[0].files,
        "totalDirs": nodes[0].dirs,
        "skipped": denied,
        "tree": tree,
    }))
}

/// Round `len` up to whole clusters (0 stays 0).
pub fn round_up(len: u64, cluster: u64) -> u64 {
    if len == 0 || cluster == 0 {
        len
    } else {
        len.div_ceil(cluster).saturating_mul(cluster)
    }
}

/// Cluster size of the volume holding `path` (4 KiB when unknown).
fn cluster_size(path: &str) -> u64 {
    let mut chars = path.chars();
    let root = match (chars.next(), chars.next()) {
        (Some(l), Some(':')) if l.is_ascii_alphabetic() => format!("{l}:\\"),
        _ => return 4096,
    };
    let w = wide(&root);
    let (mut spc, mut bps, mut free, mut total) = (0u32, 0u32, 0u32, 0u32);
    let ok = unsafe { GetDiskFreeSpaceW(w.as_ptr(), &mut spc, &mut bps, &mut free, &mut total) };
    let c = u64::from(spc) * u64::from(bps);
    if ok != 0 && c >= 512 { c } else { 4096 }
}

fn build_tree(
    nodes: &[ScanNode],
    children: &[Vec<u32>],
    idx: u32,
    path: &str,
    depth: usize,
    opts: &DiskScanOptions,
) -> Value {
    let n = &nodes[idx as usize];
    let mut obj = json!({
        "name": n.name,
        "path": path,
        "isDir": n.is_dir,
        "sizeBytes": n.total,
        "sizeLabel": format_bytes(n.total),
        "allocatedBytes": n.total_alloc,
        "allocatedLabel": format_bytes(n.total_alloc),
    });
    if !n.is_dir {
        return obj;
    }
    obj["files"] = json!(n.files);
    obj["dirs"] = json!(n.dirs);
    let kids = &children[idx as usize];
    obj["hasChildren"] = json!(!kids.is_empty() || n.folded_files > 0);
    if depth >= opts.max_depth {
        obj["children"] = Value::Null;
        return obj;
    }
    let mut sorted: Vec<u32> = kids.clone();
    sorted.sort_by(|a, b| nodes[*b as usize].total.cmp(&nodes[*a as usize].total));
    let mut out: Vec<Value> = Vec::new();
    let mut rest_bytes = n.own;
    let mut rest_alloc = n.own_alloc;
    let mut rest_count = n.folded_files;
    for (i, c) in sorted.iter().enumerate() {
        let child = &nodes[*c as usize];
        if i < opts.max_children {
            let child_path = format!("{}\\{}", path.trim_end_matches('\\'), child.name);
            out.push(build_tree(
                nodes,
                children,
                *c,
                &child_path,
                depth + 1,
                opts,
            ));
        } else {
            rest_bytes += child.total;
            rest_alloc += child.total_alloc;
            rest_count += 1;
        }
    }
    if rest_count > 0 {
        out.push(json!({
            "name": format!("({rest_count} smaller items)"),
            "path": path,
            "isDir": false,
            "aggregate": true,
            "sizeBytes": rest_bytes,
            "sizeLabel": format_bytes(rest_bytes),
            "allocatedBytes": rest_alloc,
            "allocatedLabel": format_bytes(rest_alloc),
        }));
        out.sort_by(|a, b| {
            b["sizeBytes"]
                .as_u64()
                .unwrap_or(0)
                .cmp(&a["sizeBytes"].as_u64().unwrap_or(0))
        });
    }
    obj["children"] = Value::Array(out);
    obj
}

#[cfg(test)]
mod tests {
    /// Raw enumeration speed, no tree (ADR 0069):
    /// `$env:OWL_LIST_BENCH_ROOT='C:\Windows'; cargo +1.98.0 test --release --locked --offline -p owl-bridge bench_list_dir_raw -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn bench_list_dir_raw() {
        let root = std::env::var("OWL_LIST_BENCH_ROOT").unwrap_or_else(|_| "C:/Windows".into());
        for label in ["std::fs::read_dir"] {
            let t = Instant::now();
            let (mut dirs, mut files, mut stack) = (0u64, 0u64, vec![PathBuf::from(&root)]);
            let mut list_ns = 0u128;
            while let Some(d) = stack.pop() {
                let tl = Instant::now();
                let items = list_dir(&d);
                list_ns += tl.elapsed().as_nanos();
                let Ok(items) = items else { continue };
                for it in items {
                    if it.is_dir {
                        if !it.reparse {
                            dirs += 1;
                            stack.push(d.join(&it.name));
                        }
                    } else {
                        files += 1;
                    }
                }
            }
            println!(
                "[bench-list] {label:<30} {root}: {dirs} dirs {files} files in {} ms (inside list calls {} ms, {:.1} us/dir)",
                t.elapsed().as_millis(),
                list_ns / 1_000_000,
                list_ns as f64 / 1000.0 / dirs.max(1) as f64
            );
        }
    }

    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "owl-sysmon-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn ffi_layouts_match_win32_headers() {
        assert_eq!(std::mem::size_of::<MibIfRow2>(), 1352);
        assert_eq!(std::mem::offset_of!(MibIfRow2, in_octets), 1208);
        assert_eq!(std::mem::offset_of!(MibIfRow2, out_octets), 1280);
        assert_eq!(std::mem::offset_of!(MibIfTable2, table), 8);
        assert_eq!(std::mem::size_of::<MemoryStatusEx>(), 64);
        assert_eq!(std::mem::size_of::<ProcessEntry32W>(), 568);
        assert_eq!(std::mem::size_of::<ProcessMemoryCounters>(), 80);
        assert_eq!(
            std::mem::offset_of!(ProcessMemoryCounters, private_usage),
            72
        );
        assert_eq!(std::mem::size_of::<DiskPerformance>(), 88);
    }

    #[test]
    fn rate_math_is_bounded() {
        assert_eq!(cpu_percent(100, 1000, 150, 1100), 50.0);
        assert_eq!(cpu_percent(100, 1000, 100, 1000), 0.0);
        assert_eq!(cpu_percent(0, 0, 500, 100), 0.0); // idle > total clamps
        assert_eq!(rate_per_sec(1000, 3000, 2.0), 1000);
        assert_eq!(rate_per_sec(3000, 1000, 2.0), 0); // counter reset
        assert_eq!(rate_per_sec(0, 10, 0.0), 0);
    }

    #[test]
    fn telemetry_snapshot_is_within_bounds() {
        let mon = SysMonitor::new();
        let t = mon.telemetry();
        // First frame must return immediately without a 150ms priming sleep (BE-03).
        assert_eq!(t["sampled"], false);
        assert_eq!(t["sampleMs"], 0);
        let cpu = t["cpuPercent"].as_f64().unwrap();
        assert!((0.0..=100.0).contains(&cpu), "cpu {cpu}");
        let total = t["memTotalBytes"].as_u64().unwrap();
        let used = t["memUsedBytes"].as_u64().unwrap();
        assert!(total > 256 * 1024 * 1024, "total RAM {total}");
        assert!(used <= total);
        assert!(t["cpuCount"].as_u64().unwrap() >= 1);
        assert!(t["netRxBps"].as_u64().is_some());
        assert!(t["diskReadBps"].is_null() || t["diskReadBps"].as_u64().is_some());
        // A second call computes live deltas from the recorded baseline.
        std::thread::sleep(Duration::from_millis(20));
        let again = mon.telemetry();
        assert_eq!(again["sampled"], true);
        assert!((0.0..=100.0).contains(&again["cpuPercent"].as_f64().unwrap()));
        println!("[telemetry] {t} -> {again}");
    }

    #[test]
    fn process_list_contains_self_and_kill_is_guarded() {
        let mon = SysMonitor::new();
        let t = Instant::now();
        let v = mon.processes().unwrap();
        // The first call never sleeps for a CPU baseline.
        assert_eq!(v["cpuSampled"], false);
        println!("[processes] first call {} ms", t.elapsed().as_millis());
        assert_eq!(mon.processes().unwrap()["cpuSampled"], true);
        let list = v["processes"].as_array().unwrap();
        assert!(list.len() > 5);
        let me = list
            .iter()
            .find(|p| p["pid"] == std::process::id())
            .expect("own process listed");
        assert!(me["accessible"].as_bool().unwrap());
        assert!(me["workingSetBytes"].as_u64().unwrap() > 0);
        assert!(me["exePath"].as_str().unwrap().ends_with(".exe"));
        assert!(me["exeDir"].as_str().is_some());
        assert_eq!(me["critical"], true); // own PID is protected
        assert!(list.iter().all(|p| {
            let c = p["cpuPercent"].as_f64().unwrap();
            (0.0..=100.0).contains(&c)
        }));

        // Guards: unconfirmed, own PID, System, and stale-name refusals.
        assert!(kill_process(std::process::id(), None, false).is_err());
        assert!(kill_process(std::process::id(), None, true).is_err());
        assert!(kill_process(4, None, true).is_err());
        assert!(is_critical_process(1234, "LSASS.EXE"));

        let mut child = std::process::Command::new("ping")
            .args(["-n", "60", "127.0.0.1"])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .expect("spawn ping");
        let pid = child.id();
        let err = kill_process(pid, Some("notepad.exe"), true).unwrap_err();
        assert!(err.to_string().contains("refusing"), "{err}");
        let name = kill_process(pid, Some("PING.EXE"), true).expect("kill child");
        assert!(name.eq_ignore_ascii_case("ping.exe"));
        let status = child.wait().unwrap();
        assert!(!status.success());
        assert!(kill_process(pid, Some("PING.EXE"), true).is_err());
    }

    #[test]
    fn disk_scan_totals_breakdown_and_cancel() {
        let dir = temp_dir("scan");
        fs::create_dir_all(dir.join("big").join("nested")).unwrap();
        fs::create_dir_all(dir.join("small")).unwrap();
        fs::write(
            dir.join("big").join("nested").join("blob.bin"),
            vec![0u8; 300_000],
        )
        .unwrap();
        fs::write(dir.join("big").join("a.bin"), vec![0u8; 100_000]).unwrap();
        fs::write(dir.join("small").join("note.txt"), vec![0u8; 1_000]).unwrap();
        for i in 0..30 {
            fs::write(
                dir.join("small").join(format!("f{i:02}.log")),
                vec![0u8; 10 + i],
            )
            .unwrap();
        }
        fs::write(dir.join("root.dat"), vec![0u8; 5_000]).unwrap();
        let expected: u64 =
            300_000 + 100_000 + 1_000 + (0..30).map(|i| 10 + i).sum::<u64>() + 5_000;

        let events = Mutex::new(Vec::<Value>::new());
        let root = local_path_string(&dir);
        let res = disk_scan(
            &root,
            &DiskScanOptions::default(),
            &AtomicBool::new(false),
            &|v| events.lock().unwrap().push(v),
        )
        .unwrap();
        assert_eq!(res["totalBytes"], expected);
        assert_eq!(res["files"], 34);
        assert_eq!(res["dirs"], 3);
        assert_eq!(res["cancelled"], false);
        let tree = &res["tree"];
        assert_eq!(tree["sizeBytes"], expected);
        let kids = tree["children"].as_array().unwrap();
        // Sorted largest first; folders total their whole subtree.
        assert_eq!(kids[0]["name"], "big");
        assert_eq!(kids[0]["sizeBytes"], 400_000);
        assert_eq!(kids[0]["path"], format!("{root}\\big"));
        let nested = &kids[0]["children"].as_array().unwrap()[0];
        assert_eq!(nested["name"], "nested");
        assert_eq!(nested["children"][0]["name"], "blob.bin");
        // 31 files in `small`: 24 leaves + one folded aggregate.
        let small = kids.iter().find(|k| k["name"] == "small").unwrap();
        let small_kids = small["children"].as_array().unwrap();
        assert_eq!(small_kids.len(), FILES_PER_DIR + 1);
        assert!(small_kids.iter().any(|k| k["aggregate"] == true));
        let sum: u64 = small_kids
            .iter()
            .map(|k| k["sizeBytes"].as_u64().unwrap())
            .sum();
        assert_eq!(sum, small["sizeBytes"].as_u64().unwrap());
        assert!(events.lock().unwrap().iter().any(|e| e["done"] == true));

        // Depth limit: children beyond max_depth are not inlined.
        let shallow = disk_scan(
            &root,
            &DiskScanOptions {
                max_depth: 1,
                max_children: 40,
            },
            &AtomicBool::new(false),
            &|_| {},
        )
        .unwrap();
        let big = &shallow["tree"]["children"][0];
        assert!(big["children"].is_null());
        assert_eq!(big["hasChildren"], true);

        // Cancellation returns a flagged partial result.
        let cancelled = disk_scan(
            &root,
            &DiskScanOptions::default(),
            &AtomicBool::new(true),
            &|_| {},
        )
        .unwrap();
        assert_eq!(cancelled["cancelled"], true);
        assert!(cancelled["totalBytes"].as_u64().unwrap() <= expected);
        assert!(
            disk_scan(
                &format!("{root}\\missing"),
                &DiskScanOptions::default(),
                &AtomicBool::new(false),
                &|_| {}
            )
            .is_err()
        );
        fs::remove_dir_all(&dir).ok();
    }

    fn proc(pid: u32, ppid: u32, name: &str, created: u64) -> ProcessInfo {
        ProcessInfo {
            pid,
            parent_pid: ppid,
            name: name.into(),
            exe_path: None,
            threads: 1,
            working_set: 0,
            private_bytes: None,
            created_ticks: created,
            cpu_percent: 0.0,
            accessible: true,
        }
    }

    #[test]
    fn kill_tree_plan_orders_deepest_first_and_guards_protected_processes() {
        let me = 9000;
        let list = vec![
            proc(4, 0, "System", 1),
            proc(700, 4, "wininit.exe", 2),
            proc(1000, 700, "explorer.exe", 10),
            proc(me, 1000, "OwlCommander.exe", 20),
            proc(2000, 1000, "Code.exe", 30),
            proc(2100, 2000, "Code.exe", 31),
            proc(2110, 2100, "node.exe", 32),
            proc(2200, 2000, "conhost.exe", 33),
            proc(2300, 2000, "csrss.exe", 34), // critical descendant → skipped
            proc(2310, 2300, "child-of-critical.exe", 35),
            // Recycled PID: claims Code.exe as parent but started earlier.
            proc(2400, 2000, "stale.exe", 5),
        ];
        let plan = plan_kill_tree(&list, 2000, me).unwrap();
        let order: Vec<u32> = plan.order.iter().map(|(p, _)| *p).collect();
        assert_eq!(*order.last().unwrap(), 2000, "target last");
        let pos = |pid| order.iter().position(|p| *p == pid).unwrap();
        assert!(pos(2110) < pos(2100), "grandchild before child");
        assert!(order.contains(&2200));
        assert!(
            !order.contains(&2300) && !order.contains(&2310),
            "critical subtree spared"
        );
        assert!(!order.contains(&2400), "stale PPID is not a descendant");
        assert_eq!(
            plan.skipped,
            vec![(2300, "csrss.exe".to_string(), "protected system process")]
        );

        // Ancestors of the bridge, the bridge itself and critical targets are refused.
        assert_eq!(ancestor_pids(&list, me), vec![1000, 700, 4]);
        for target in [1000, me, 4, 700] {
            assert!(plan_kill_tree(&list, target, me).is_err(), "{target}");
        }
        assert!(plan_kill_tree(&list, 1, me).is_err(), "missing pid");
    }

    #[test]
    fn kill_tree_requires_confirmation_and_expected_name() {
        assert!(kill_process_tree(999_999, Some("x.exe"), false).is_err());
        assert!(kill_process_tree(999_999, None, true).is_err());
        let err = kill_process_tree(4, Some("System"), true)
            .unwrap_err()
            .to_string();
        assert!(err.contains("Refusing"), "{err}");
    }

    #[test]
    fn process_list_reports_private_bytes_and_start_time() {
        let mon = SysMonitor::new();
        let v = mon.processes().unwrap();
        let me = v["processes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["pid"] == std::process::id())
            .cloned()
            .unwrap();
        assert!(me["privateBytes"].as_u64().unwrap() > 0);
        assert!(me["createdTicks"].as_u64().unwrap() > 0);
        let started = me["startedMs"].as_u64().unwrap();
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis() as u64;
        assert!(started <= now && now - started < 24 * 3600 * 1000);
        assert_eq!(filetime_to_unix_ms(116_444_736_000_000_000 + 10_000), 1);
    }

    #[test]
    fn fast_scan_estimates_cluster_allocation() {
        assert_eq!(round_up(0, 4096), 0);
        assert_eq!(round_up(1, 4096), 4096);
        assert_eq!(round_up(4096, 4096), 4096);
        assert_eq!(round_up(4097, 4096), 8192);
        let dir = temp_dir("alloc");
        fs::write(dir.join("one.bin"), vec![1u8; 10]).unwrap();
        let out = disk_scan(
            &dir.to_string_lossy(),
            &DiskScanOptions::default(),
            &AtomicBool::new(false),
            &|_| {},
        )
        .unwrap();
        let cluster = cluster_size(&dir.to_string_lossy());
        assert_eq!(out["logicalBytes"], 10);
        assert_eq!(out["allocatedBytes"], cluster);
        assert_eq!(out["allocatedEstimated"], true);
        assert_eq!(out["method"], "fast-scan");
        assert_eq!(out["tree"]["children"][0]["allocatedBytes"], cluster);
        fs::remove_dir_all(&dir).ok();
    }
}
