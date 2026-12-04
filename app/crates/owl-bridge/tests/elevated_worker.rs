//! Runs the real `owl-bridge.exe --elevated-worker` *without* UAC (decision
//! 0064) to exercise the pipe, PID verification, framing and closed verb set
//! end to end. Elevation itself (the `runas` consent) is a manual check.

use owl_bridge::elevate::{WORKER_FLAG, read_frame, write_frame};
use serde_json::json;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

fn nonce(tag: u64) -> String {
    let t = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos() as u64;
    format!("{:016x}{:016x}", t, tag ^ 0x5a5a_5a5a)
}

fn wait_exit(child: &mut std::process::Child, within: Duration) -> Option<i32> {
    let until = Instant::now() + within;
    while Instant::now() < until {
        if let Some(st) = child.try_wait().unwrap() {
            return st.code();
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    None
}

#[test]
fn worker_serves_only_its_parent_over_a_framed_pipe() {
    let me = std::process::id();
    let pipe = format!(r"\\.\pipe\OwlCommander-elev-{me}-{}", nonce(1));
    let mut child = Command::new(env!("CARGO_BIN_EXE_owl-bridge"))
        .args([
            WORKER_FLAG.to_string(),
            format!("--elev-parent={me}"),
            format!("--elev-pipe={pipe}"),
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(10);
    let mut io = loop {
        match std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(&pipe)
        {
            Ok(f) => break f,
            Err(e) if Instant::now() < deadline => {
                assert!(child.try_wait().unwrap().is_none(), "worker exited: {e}");
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(e) => panic!("worker pipe never appeared: {e}"),
        }
    };
    write_frame(&mut io, &json!({ "op": "ping" })).unwrap();
    let pong = read_frame(&mut io).unwrap();
    assert_eq!(pong["ok"], true);
    assert_eq!(pong["pid"], child.id());
    assert!(pong["elevated"].is_boolean());

    // Unknown verbs and bad letters are refused; nothing outside the closed set runs.
    write_frame(&mut io, &json!({ "op": "delete", "path": "C:\\x" })).unwrap();
    assert_eq!(read_frame(&mut io).unwrap()["error"], "unknown op");
    write_frame(&mut io, &json!({ "op": "open_volume", "letter": "C:\\" })).unwrap();
    assert_eq!(
        read_frame(&mut io).unwrap()["error"],
        "invalid volume letter"
    );

    // Non-elevated: the volume open is denied and reported, not hung.
    write_frame(&mut io, &json!({ "op": "open_volume", "letter": "C" })).unwrap();
    let vol = read_frame(&mut io).unwrap();
    if pong["elevated"] == false {
        assert_eq!(vol["ok"], false, "{vol}");
        assert!(vol["error"].as_str().unwrap().contains("Denied"), "{vol}");
    } else {
        assert_eq!(vol["ok"], true, "{vol}");
        assert!(vol["handle"].as_u64().unwrap() != 0);
    }

    write_frame(&mut io, &json!({ "op": "shutdown" })).unwrap();
    assert_eq!(read_frame(&mut io).unwrap()["ok"], true);
    drop(io);
    assert_eq!(wait_exit(&mut child, Duration::from_secs(10)), Some(0));
}

#[test]
fn worker_rejects_malformed_arguments() {
    let me = std::process::id();
    for args in [
        // Pipe name bound to a different PID.
        vec![
            WORKER_FLAG.to_string(),
            format!("--elev-parent={me}"),
            format!(r"--elev-pipe=\\.\pipe\OwlCommander-elev-1-{}", nonce(2)),
        ],
        // Missing pipe.
        vec![WORKER_FLAG.to_string(), format!("--elev-parent={me}")],
    ] {
        let mut child = Command::new(env!("CARGO_BIN_EXE_owl-bridge"))
            .args(&args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        assert_eq!(
            wait_exit(&mut child, Duration::from_secs(10)),
            Some(2),
            "{args:?}"
        );
    }
}

#[test]
fn worker_exits_when_its_parent_is_gone() {
    // A short-lived parent: `cmd /c exit` finishes almost immediately.
    let mut parent = Command::new("cmd.exe")
        .args(["/c", "ping -n 2 127.0.0.1 >NUL"])
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let ppid = parent.id();
    let pipe = format!(r"\\.\pipe\OwlCommander-elev-{ppid}-{}", nonce(3));
    let mut child = Command::new(env!("CARGO_BIN_EXE_owl-bridge"))
        .args([
            WORKER_FLAG.to_string(),
            format!("--elev-parent={ppid}"),
            format!("--elev-pipe={pipe}"),
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    // We are not the parent: our connection is rejected (worker keeps
    // waiting for the real parent), then the parent exits and so does the worker.
    let deadline = Instant::now() + Duration::from_secs(5);
    while Instant::now() < deadline {
        if let Ok(mut f) = std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(&pipe)
        {
            let _ = write_frame(&mut f, &json!({ "op": "ping" }));
            assert!(
                read_frame(&mut f).is_err(),
                "a non-parent client must not be served"
            );
            break;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    parent.wait().unwrap();
    assert_eq!(wait_exit(&mut child, Duration::from_secs(10)), Some(0));
}
