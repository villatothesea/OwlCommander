//! POC: "Everything-path" name index built on the app's existing $MFT reader.
//!
//! Reuses `win_disk_scan.rs` (std-only) via #[path]. Builds a flat name index
//! from the MFT of every fixed NTFS volume, then benchmarks substring queries.
//!
//! Run from any terminal: it self-elevates (UAC) because opening `\\.\X:` needs
//! admin; the elevated child prints to its own console and writes a report to
//! %TEMP%\owl-index-bench.txt.

#[path = "../../../vendor/gpui-component/examples/dock/src/win_disk_scan.rs"]
mod disk;

use std::io::Write as _;
use std::sync::atomic::AtomicBool;
use std::time::Instant;

use windows::Win32::Foundation::{CloseHandle, GENERIC_READ};
use windows::Win32::Storage::FileSystem::{
    CreateFileW, FILE_ATTRIBUTE_NORMAL, FILE_SHARE_READ, FILE_SHARE_WRITE, GetDriveTypeW,
    GetLogicalDrives, GetVolumeInformationW, OPEN_EXISTING,
};
use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS_EX};
use windows::Win32::System::Threading::GetCurrentProcess;
use windows::Win32::System::WindowsProgramming::DRIVE_FIXED;
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
use windows::core::PCWSTR;

fn working_set() -> u64 {
    unsafe {
        let mut c = PROCESS_MEMORY_COUNTERS_EX::default();
        c.cb = std::mem::size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32;
        let p = &mut c as *mut PROCESS_MEMORY_COUNTERS_EX
            as *mut windows::Win32::System::ProcessStatus::PROCESS_MEMORY_COUNTERS;
        if GetProcessMemoryInfo(GetCurrentProcess(), p, c.cb).is_ok() {
            c.WorkingSetSize as u64
        } else {
            0
        }
    }
}

fn volume_readable(letter: char) -> bool {
    let path = format!("\\\\.\\{letter}:");
    let w: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
    unsafe {
        let h = CreateFileW(
            PCWSTR(w.as_ptr()),
            GENERIC_READ.0,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            None,
            OPEN_EXISTING,
            FILE_ATTRIBUTE_NORMAL,
            None,
        );
        match h {
            Ok(h) => {
                let _ = CloseHandle(h);
                true
            }
            Err(_) => false,
        }
    }
}

fn self_elevate(report: &str) {
    let exe = std::env::current_exe().unwrap();
    let exe_w: Vec<u16> = exe
        .to_string_lossy()
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    let arg = format!("--report \"{report}\"");
    let arg_w: Vec<u16> = arg.encode_utf16().chain(std::iter::once(0)).collect();
    let verb: Vec<u16> = "runas\0".encode_utf16().collect();
    unsafe {
        let r = ShellExecuteW(
            None,
            PCWSTR(verb.as_ptr()),
            PCWSTR(exe_w.as_ptr()),
            PCWSTR(arg_w.as_ptr()),
            None,
            SW_SHOWNORMAL,
        );
        if r.0 as isize <= 32 {
            eprintln!("elevation failed ({})", r.0 as isize);
        } else {
            println!("elevated instance launched; report -> {report}");
        }
    }
}

fn ntfs_fixed_drives() -> Vec<char> {
    let mut out = Vec::new();
    unsafe {
        let mask = GetLogicalDrives();
        for i in 0..26u8 {
            if mask & (1 << i) == 0 {
                continue;
            }
            let letter = (b'A' + i) as char;
            let root = format!("{letter}:\\");
            let rw: Vec<u16> = root.encode_utf16().chain(std::iter::once(0)).collect();
            if GetDriveTypeW(PCWSTR(rw.as_ptr())) != DRIVE_FIXED {
                continue;
            }
            let mut fsname = [0u16; 32];
            if GetVolumeInformationW(
                PCWSTR(rw.as_ptr()),
                None,
                None,
                None,
                None,
                Some(&mut fsname),
            )
            .is_ok()
            {
                let s = String::from_utf16_lossy(&fsname)
                    .trim_end_matches('\0')
                    .to_string();
                if s == "NTFS" {
                    out.push(letter);
                }
            }
        }
    }
    out
}

struct Row {
    name_lower: String,
    path: String,
    is_dir: bool,
    size: u64,
}

fn flatten(node: &disk::ScanNode, rows: &mut Vec<Row>) {
    for c in &node.children {
        rows.push(Row {
            name_lower: c.name.to_lowercase(),
            path: c.path.clone(),
            is_dir: c.is_dir,
            size: c.size,
        });
        flatten(c, rows);
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let report = args
        .iter()
        .position(|a| a == "--report")
        .and_then(|i| args.get(i + 1))
        .map(|s| s.trim_matches('"').to_string())
        .unwrap_or_else(|| {
            std::env::temp_dir()
                .join("owl-index-bench.txt")
                .to_string_lossy()
                .into_owned()
        });

    if !volume_readable('C') {
        println!("not elevated — relaunching with UAC…");
        self_elevate(&report);
        return;
    }

    let mut out = String::new();
    let mut emit = |s: String| {
        println!("{s}");
        out.push_str(&s);
        out.push('\n');
    };

    emit(format!("index-bench pid={} (elevated)", std::process::id()));
    let drives = ntfs_fixed_drives();
    emit(format!("NTFS fixed drives: {:?}", drives));

    let ws0 = working_set();
    let t0 = Instant::now();
    let mut rows: Vec<Row> = Vec::new();
    let cancel = AtomicBool::new(false);
    for letter in &drives {
        let drive = format!("{letter}:");
        let snap = std::sync::Mutex::new(None);
        let res = disk::scan_drive(&drive, &cancel, &|s| *snap.lock().unwrap() = Some(s));
        let snap = snap.into_inner().unwrap();
        match (res, snap) {
            (Ok(()), Some(s)) => {
                emit(format!(
                    "  {drive} files={} folders={} mft_read+tree={}ms",
                    s.files, s.folders, s.elapsed_ms
                ));
                let tf = Instant::now();
                flatten(&s.tree, &mut rows);
                emit(format!("    flatten->rows: {}ms", tf.elapsed().as_millis()));
            }
            (r, _) => emit(format!("  {drive} scan failed: {r:?}")),
        }
    }
    let build_ms = t0.elapsed().as_millis();
    let ws1 = working_set();
    emit(format!(
        "INDEX: rows={} build_total={}ms ws_delta={:.1}MB (ws {}->{:.1}MB)",
        rows.len(),
        build_ms,
        (ws1 - ws0) as f64 / 1e6,
        ws0 / 1_000_000,
        ws1 as f64 / 1e6
    ));

    // Query bench: case-insensitive substring on name, plus a scoped variant.
    for needle in ["desktop.ini", "owl", ".dll", "report", "zzzqqq"] {
        let nl = needle.to_lowercase();
        let t = Instant::now();
        let hits: Vec<&Row> = rows.iter().filter(|r| r.name_lower.contains(&nl)).collect();
        let us = t.elapsed().as_micros();
        emit(format!(
            "query '{needle}': {} hits in {}us (e.g. {})",
            hits.len(),
            us,
            hits.first().map(|r| r.path.as_str()).unwrap_or("-")
        ));
    }

    // Scoped query (path-prefix filter) — what an in-folder search becomes.
    let t = Instant::now();
    let prefix = "C:\\Windows\\".to_lowercase();
    let hits = rows
        .iter()
        .filter(|r| r.path.to_lowercase().starts_with(&prefix) && r.name_lower.contains("exe"))
        .count();
    emit(format!(
        "scoped 'exe' under C:\\Windows: {} hits in {}us",
        hits,
        t.elapsed().as_micros()
    ));

    let _ = std::fs::File::create(&report).and_then(|mut f| f.write_all(out.as_bytes()));
    println!("\nreport written to {report}\npress Enter to exit");
    let mut buf = String::new();
    let _ = std::io::stdin().read_line(&mut buf);
}
