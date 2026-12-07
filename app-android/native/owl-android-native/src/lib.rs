//! `owl-android-native`: Native Android JNI + Rust stdlib extension (`nshm`)
//! for OwlCommander Android.
//!
//! Exposes real Android system capabilities that the prebuilt JS/QuickJS layer
//! cannot reach on its own:
//! - True cold app restart for instant OTA reload (`restartApp`)
//! - Exact Android 11+ All Files permission check & direct per-app Settings jump
//!   (`hasAllFilesPermission`, `openAllFilesPermission`)
//! - Zero-dependency system `android.graphics.pdf.PdfRenderer` page count & PNG
//!   rendering (`getPdfPageCount`, `renderPdfPage`)
//! - Streaming multi-GB file copy/move (`nativeCopyFile`, `nativeMoveFile`)
//! - Raw binary LAN TCP transport (`tcpConnect`, `tcpSendBase64`, `tcpRecvBase64`, `tcpClose`)
//! - Real APK archive icon & metadata extraction (`extractApkIcon`)

mod fs_net;
mod peer_host;
mod qr_decode;

#[cfg(target_os = "android")]
mod android_jni;

use nsh_core::prelude::*;
use serde_json::{Value, json};
use std::future::poll_fn;
use std::sync::{Arc, Mutex};
use std::task::{Poll, Waker};

#[native_module("owl-android-native")]
fn native(registry: &mut Registry) {
    registry.module::<OwlAndroidNative>();
}

async fn run_blocking_json<F>(f: F) -> String
where
    F: FnOnce() -> Value + Send + 'static,
{
    let slot: Arc<Mutex<(Option<String>, Option<Waker>)>> = Arc::new(Mutex::new((None, None)));
    let slot_bg = Arc::clone(&slot);
    let spawned = std::thread::Builder::new()
        .name("owl-android-native-worker".into())
        .spawn(move || {
            let result = match std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)) {
                Ok(v) => v.to_string(),
                Err(_) => json!({ "ok": false, "error": "native worker panicked" }).to_string(),
            };
            let waker = {
                let mut guard = slot_bg.lock().unwrap_or_else(|e| e.into_inner());
                guard.0 = Some(result);
                guard.1.take()
            };
            if let Some(w) = waker {
                w.wake();
            }
        });
    if let Err(err) = spawned {
        return json!({ "ok": false, "error": format!("failed to spawn worker thread: {err}") })
            .to_string();
    }
    poll_fn(move |cx| {
        let mut guard = slot.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(val) = guard.0.take() {
            return Poll::Ready(val);
        }
        guard.1 = Some(cx.waker().clone());
        Poll::Pending
    })
    .await
}

#[module]
pub struct OwlAndroidNative;

#[module(flat)]
impl OwlAndroidNative {
    /// Returns true when running inside the real Android JNI runtime.
    pub fn is_android_jni_available() -> bool {
        #[cfg(target_os = "android")]
        {
            android_jni::is_jni_ready()
        }
        #[cfg(not(target_os = "android"))]
        {
            false
        }
    }

    /// JSON report of available native capabilities on this host.
    pub fn capabilities_json() -> String {
        #[cfg(target_os = "android")]
        let jni_ready = android_jni::is_jni_ready();
        #[cfg(not(target_os = "android"))]
        let jni_ready = false;

        json!({
            "android": cfg!(target_os = "android"),
            "jni": jni_ready,
            "restartApp": jni_ready,
            "allFilesPermission": jni_ready,
            "pdfRenderer": jni_ready,
            "apkIcon": jni_ready,
            "apkInstall": jni_ready,
            "apkInAppUpdate": jni_ready,
            "openWithSystem": jni_ready,
            "qrDecode": true,
            "qrLiveCamera": jni_ready,
            "lanDiscovery": true,
            "peerHost": true,
            "screenOrientation": jni_ready,
            "streamFs": true,
            "rawTcp": true
        })
        .to_string()
    }

    /// Checks `Environment.isExternalStorageManager()` on Android 11+ (API 30+).
    pub fn has_all_files_permission() -> String {
        #[cfg(target_os = "android")]
        {
            android_jni::has_all_files_permission().to_string()
        }
        #[cfg(not(target_os = "android"))]
        {
            json!({ "granted": true, "sdkInt": 0, "supported": false }).to_string()
        }
    }

    /// Launches Android's per-app "Allow management of all files" toggle screen.
    pub fn open_all_files_permission() -> String {
        #[cfg(target_os = "android")]
        {
            android_jni::open_all_files_permission().to_string()
        }
        #[cfg(not(target_os = "android"))]
        {
            json!({ "ok": false, "error": "android_only" }).to_string()
        }
    }

    /// Performs a true cold process restart via `AlarmManager` + `Intent.makeRestartActivityTask`
    /// + `Process.killProcess(myPid)` so a newly downloaded NSH OTA package loads immediately.
    pub fn restart_app() -> String {
        #[cfg(target_os = "android")]
        {
            android_jni::restart_app().to_string()
        }
        #[cfg(not(target_os = "android"))]
        {
            json!({ "ok": false, "error": "android_only" }).to_string()
        }
    }

    /// Requests Android Activity orientation (`"landscape"` / `"portrait"` / `"unspecified"`).
    pub fn set_screen_orientation(mode: String) -> String {
        #[cfg(target_os = "android")]
        {
            android_jni::set_screen_orientation(&mode).to_string()
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = mode;
            json!({ "ok": false, "error": "android_only" }).to_string()
        }
    }

    /// Returns total page count of a local PDF file using Android's system `PdfRenderer`.
    pub async fn get_pdf_page_count(path: String) -> String {
        run_blocking_json(move || {
            #[cfg(target_os = "android")]
            {
                android_jni::get_pdf_page_count(&path)
            }
            #[cfg(not(target_os = "android"))]
            {
                let _ = path;
                json!({ "ok": false, "error": "android_only" })
            }
        })
        .await
    }

    /// Renders a PDF page via Android `PdfRenderer` into a cached PNG and returns its `file://` URI.
    pub async fn render_pdf_page(path: String, page_index: i32, max_width: i32) -> String {
        run_blocking_json(move || {
            #[cfg(target_os = "android")]
            {
                android_jni::render_pdf_page(&path, page_index, max_width)
            }
            #[cfg(not(target_os = "android"))]
            {
                let _ = (path, page_index, max_width);
                json!({ "ok": false, "error": "android_only" })
            }
        })
        .await
    }

    /// Extracts an uninstalled `.apk`'s real app icon PNG and metadata into cache.
    pub async fn extract_apk_icon(path: String) -> String {
        run_blocking_json(move || {
            #[cfg(target_os = "android")]
            {
                android_jni::extract_apk_icon(&path)
            }
            #[cfg(not(target_os = "android"))]
            {
                let _ = path;
                json!({ "ok": false, "error": "android_only" })
            }
        })
        .await
    }

    /// Checks `canRequestPackageInstalls()` and launches Android's native APK installer
    /// (or jumps directly to OwlCommander's "Install unknown apps" toggle if not yet granted).
    pub async fn install_apk(path: String) -> String {
        run_blocking_json(move || {
            #[cfg(target_os = "android")]
            {
                android_jni::install_apk(&path)
            }
            #[cfg(not(target_os = "android"))]
            {
                let _ = path;
                json!({ "ok": false, "status": "error", "error": "android_only" })
            }
        })
        .await
    }

    /// Streams an APK directly inside the app via Android `HttpURLConnection` into app cache
    /// and immediately invokes `install_apk()` without bouncing out to an external browser.
    pub async fn download_and_install_apk(url: String) -> String {
        run_blocking_json(move || {
            #[cfg(target_os = "android")]
            {
                android_jni::download_and_install_apk(&url)
            }
            #[cfg(not(target_os = "android"))]
            {
                let _ = url;
                json!({ "ok": false, "status": "error", "error": "android_only" })
            }
        })
        .await
    }

    /// Streams an APK across multiple prioritized mirrors (`[{ name, url }, ...]`) with fast
    /// 6s connect / 15s read failover and launches Android's native installer on first success.
    pub async fn download_and_install_apk_mirrors(mirrors_json: String) -> String {
        run_blocking_json(move || {
            #[cfg(target_os = "android")]
            {
                android_jni::download_and_install_apk_mirrors(&mirrors_json)
            }
            #[cfg(not(target_os = "android"))]
            {
                let _ = mirrors_json;
                json!({ "ok": false, "status": "error", "error": "android_only" })
            }
        })
        .await
    }

    /// Returns live streaming progress `{ active, received, total, mirror }` of APK download.
    pub fn get_apk_download_progress() -> String {
        #[cfg(target_os = "android")]
        {
            android_jni::get_apk_download_progress().to_string()
        }
        #[cfg(not(target_os = "android"))]
        {
            json!({ "active": false, "received": 0, "total": 0, "mirror": "" }).to_string()
        }
    }

    /// Opens any local file in another installed Android app via a safe `content://` URI chooser.
    pub async fn open_file_with_system(path: String, mime_type: String) -> String {
        run_blocking_json(move || {
            #[cfg(target_os = "android")]
            {
                android_jni::open_file_with_system(&path, &mime_type)
            }
            #[cfg(not(target_os = "android"))]
            {
                let _ = (path, mime_type);
                json!({ "ok": false, "error": "android_only" })
            }
        })
        .await
    }

    /// Streams a file copy of arbitrary size (GB+) without NSH's 8 MiB `writeFile` cap.
    pub async fn native_copy_file(src: String, dst: String) -> String {
        run_blocking_json(move || fs_net::copy_file_streaming(&src, &dst)).await
    }

    /// Atomically moves or cross-volume streaming-moves a file of arbitrary size (GB+).
    pub async fn native_move_file(src: String, dst: String) -> String {
        run_blocking_json(move || fs_net::move_file_streaming(&src, &dst)).await
    }

    /// Opens a raw binary TCP connection (LAN OwlPeer transport).
    pub async fn tcp_connect(host: String, port: i32, timeout_ms: i32) -> String {
        run_blocking_json(move || fs_net::tcp_connect(&host, port, timeout_ms)).await
    }

    /// Writes base64-encoded raw binary bytes to an open TCP connection.
    pub async fn tcp_send_base64(conn_id: i32, data_b64: String) -> String {
        run_blocking_json(move || fs_net::tcp_send_base64(conn_id, &data_b64)).await
    }

    /// Reads up to `max_bytes` raw binary bytes (returned as base64) from an open TCP connection.
    pub async fn tcp_recv_base64(conn_id: i32, max_bytes: i32, timeout_ms: i32) -> String {
        run_blocking_json(move || fs_net::tcp_recv_base64(conn_id, max_bytes, timeout_ms)).await
    }

    /// Closes an open raw TCP connection.
    pub async fn tcp_close(conn_id: i32) -> String {
        run_blocking_json(move || fs_net::tcp_close(conn_id)).await
    }

    /// Decodes a real QR code from a local JPEG/PNG image using `rqrr`.
    pub async fn decode_qr_from_image(path: String) -> String {
        run_blocking_json(move || qr_decode::decode_qr_from_image(&path)).await
    }

    /// Opens the full-screen 60fps Android Camera2 + TextureView live QR scanner overlay.
    /// Automatically requests CAMERA permission if needed and decodes YUV_420_888 Y-planes directly in Rust.
    pub fn start_live_qr_scan() -> String {
        #[cfg(target_os = "android")]
        {
            android_jni::start_live_qr_scan().to_string()
        }
        #[cfg(not(target_os = "android"))]
        {
            json!({ "ok": false, "state": "error", "error": "android_only" }).to_string()
        }
    }

    /// Polls live Camera2 QR scanner state (`scanning` / `decoded` / `cancelled` / `needs_permission` / `error`).
    pub fn poll_live_qr_scan() -> String {
        #[cfg(target_os = "android")]
        {
            android_jni::poll_live_qr_scan().to_string()
        }
        #[cfg(not(target_os = "android"))]
        {
            json!({ "ok": false, "state": "idle", "error": "android_only" }).to_string()
        }
    }

    /// Closes the live Camera2 QR scanner overlay and releases camera hardware.
    pub fn stop_live_qr_scan() -> String {
        #[cfg(target_os = "android")]
        {
            android_jni::stop_live_qr_scan().to_string()
        }
        #[cfg(not(target_os = "android"))]
        {
            json!({ "ok": true }).to_string()
        }
    }

    /// Starts (or updates) the embedded Android `owlpeer-v1` E2EE TCP Host so paired PCs
    /// can browse and transfer phone storage directly from PC's `REMOTE` sidebar.
    pub fn start_peer_host(config_json: String) -> String {
        peer_host::start_peer_host(&config_json).to_string()
    }

    /// Stops the embedded Android `owlpeer-v1` E2EE TCP Host.
    pub fn stop_peer_host() -> String {
        peer_host::stop_peer_host().to_string()
    }

    /// Returns current status `{ running, hostId, pub, port, direct, authorizedCount }` of the mobile OwlPeer Host.
    pub fn get_peer_host_status() -> String {
        peer_host::get_peer_host_status().to_string()
    }

    /// Adds a paired PC's base64url Ed25519 public key to the live mobile OwlPeer Host whitelist.
    pub fn authorize_peer_key(pub_b64: String) -> String {
        peer_host::authorize_peer_key(&pub_b64).to_string()
    }

    /// Removes a revoked PC's base64url Ed25519 public key from the mobile OwlPeer Host whitelist.
    pub fn revoke_peer_key(pub_b64: String) -> String {
        peer_host::revoke_peer_key(&pub_b64).to_string()
    }

    /// Broadcasts UDP `owlpeer_discover_v1` on port 19428 and collects online LAN PCs.
    pub async fn discover_lan_peers(timeout_ms: i32) -> String {
        run_blocking_json(move || fs_net::discover_lan_peers(timeout_ms)).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine as _;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    #[test]
    fn streaming_copy_and_move_handle_binary_data() {
        let dir = std::env::temp_dir().join(format!(
            "owl-android-native-test-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let src = dir.join("big.bin");
        let dst = dir.join("sub").join("copy.bin");
        let moved = dir.join("sub").join("moved.bin");

        let payload: Vec<u8> = (0..(512 * 1024)).map(|i| (i % 251) as u8).collect();
        std::fs::write(&src, &payload).unwrap();

        let copy_res = fs_net::copy_file_streaming(src.to_str().unwrap(), dst.to_str().unwrap());
        assert_eq!(copy_res["ok"], true);
        assert_eq!(copy_res["bytes"], payload.len() as u64);
        assert_eq!(std::fs::read(&dst).unwrap(), payload);

        let move_res = fs_net::move_file_streaming(dst.to_str().unwrap(), moved.to_str().unwrap());
        assert_eq!(move_res["ok"], true);
        assert!(!dst.exists());
        assert_eq!(std::fs::read(&moved).unwrap(), payload);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn raw_binary_tcp_roundtrip_preserves_arbitrary_bytes() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port() as i32;
        let server = std::thread::spawn(move || {
            let (mut sock, _) = listener.accept().unwrap();
            let mut buf = [0u8; 8];
            sock.read_exact(&mut buf).unwrap();
            buf.reverse();
            sock.write_all(&buf).unwrap();
        });

        let conn = fs_net::tcp_connect("127.0.0.1", port, 3000);
        assert_eq!(conn["ok"], true);
        let conn_id = conn["connId"].as_i64().unwrap() as i32;

        let raw = [0x00u8, 0xff, 0x7f, 0x80, 0xde, 0xad, 0xbe, 0xef];
        let b64 = base64::engine::general_purpose::STANDARD.encode(raw);
        let sent = fs_net::tcp_send_base64(conn_id, &b64);
        assert_eq!(sent["ok"], true);
        assert_eq!(sent["bytes"], 8);

        let recv = fs_net::tcp_recv_base64(conn_id, 64, 3000);
        assert_eq!(recv["ok"], true);
        let got = base64::engine::general_purpose::STANDARD
            .decode(recv["dataB64"].as_str().unwrap())
            .unwrap();
        assert_eq!(got, vec![0xef, 0xbe, 0xad, 0xde, 0x80, 0x7f, 0xff, 0x00]);

        let closed = fs_net::tcp_close(conn_id);
        assert_eq!(closed["ok"], true);
        server.join().unwrap();
    }

    #[test]
    fn iso_18004_ts_qr_encoder_output_decodes_verbatim_with_rqrr() {
        // Cross-verification: matrix generated by our pure-TS `qrEncoder.ts`
        // (ISO/IEC 18004 Byte Mode, EC Level M, Version 9/10) rendered to a real PNG
        // with 4-module quiet zone and decoded end-to-end by `rqrr`.
        let vec_json: serde_json::Value =
            serde_json::from_str(include_str!("../qr_test_vector.json")).unwrap();
        let expected_uri = vec_json["uri"].as_str().unwrap();
        let size = vec_json["size"].as_u64().unwrap() as u32;
        let rows: Vec<&str> = vec_json["rows"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| r.as_str().unwrap())
            .collect();
        assert_eq!(rows.len() as u32, size);

        let scale = 6u32;
        let quiet = 4u32;
        let img_dim = (size + quiet * 2) * scale;
        let mut img = image::GrayImage::from_pixel(img_dim, img_dim, image::Luma([255u8]));
        for (r, row_str) in rows.iter().enumerate() {
            for (c, ch) in row_str.chars().enumerate() {
                if ch == '#' {
                    let ox = (c as u32 + quiet) * scale;
                    let oy = (r as u32 + quiet) * scale;
                    for dy in 0..scale {
                        for dx in 0..scale {
                            img.put_pixel(ox + dx, oy + dy, image::Luma([0u8]));
                        }
                    }
                }
            }
        }

        let png_path = std::env::temp_dir().join(format!(
            "owl-qr-cross-test-{}.png",
            std::process::id()
        ));
        img.save(&png_path).unwrap();

        let res = qr_decode::decode_qr_from_image(png_path.to_str().unwrap());
        let _ = std::fs::remove_file(&png_path);
        assert_eq!(res["ok"], true, "rqrr failed to decode our QR: {res}");
        assert_eq!(res["text"].as_str().unwrap(), expected_uri);

        // Also test Camera2 YUV_420_888 Y-plane direct grayscale decode with row_stride padding!
        let w = img.width() as usize;
        let h = img.height() as usize;
        let row_stride = w + 32;
        let mut y_plane = vec![128u8; row_stride * h];
        for y in 0..h {
            for x in 0..w {
                y_plane[y * row_stride + x] = img.get_pixel(x as u32, y as u32).0[0];
            }
        }
        let live_decoded = qr_decode::decode_qr_from_luma(&y_plane, w, h, row_stride);
        assert_eq!(
            live_decoded.as_deref(),
            Some(expected_uri),
            "Camera2 Y-plane direct rqrr decode failed"
        );

        // Verify ECC "L" ~194-byte offer placed inside the center 45% of a 1280x720 Camera2 frame
        // (simulating real phone-vs-PC-monitor framing) with both pixel_stride=1 and pixel_stride=2!
        let l_json: serde_json::Value =
            serde_json::from_str(include_str!("../qr_test_vector_l.json")).unwrap();
        let offer_180 = l_json["uri"].as_str().unwrap();
        assert!(offer_180.len() >= 180, "offer length = {}", offer_180.len());
        let l_rows: Vec<&str> = l_json["rows"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| r.as_str().unwrap())
            .collect();
        let l_n = l_rows.len();
        assert!(l_n >= 41 && l_n <= 57, "ECC L 194-byte QR should be compact (got {l_n}x{l_n})");

        let frame_w = 1280usize;
        let frame_h = 720usize;
        let qr_scale = 4usize;
        let quiet_px = 4 * qr_scale;
        let qr_box = l_n * qr_scale + quiet_px * 2;
        let ox = (frame_w - qr_box) / 2;
        let oy = (frame_h - qr_box) / 2;

        // pixel_stride = 1 with 64-byte row_stride alignment padding
        let stride1 = frame_w + 64;
        let mut frame1 = vec![48u8; stride1 * frame_h];
        for y in 0..qr_box {
            for x in 0..qr_box {
                frame1[(oy + y) * stride1 + (ox + x)] = 250u8;
            }
        }
        for (r, row_str) in l_rows.iter().enumerate() {
            for (c, ch) in row_str.chars().enumerate() {
                if ch == '#' {
                    let bx = ox + quiet_px + c * qr_scale;
                    let by = oy + quiet_px + r * qr_scale;
                    for dy in 0..qr_scale {
                        for dx in 0..qr_scale {
                            frame1[(by + dy) * stride1 + (bx + dx)] = 16u8;
                        }
                    }
                }
            }
        }
        assert_eq!(
            qr_decode::decode_qr_from_luma_strided(&frame1, frame_w, frame_h, stride1, 1).as_deref(),
            Some(offer_180),
            "1280x720 center-cropped ECC L 180B QR (pixel_stride=1) failed"
        );

        // pixel_stride = 2 interleaved safety check
        let stride2 = frame_w * 2 + 32;
        let mut frame2 = vec![99u8; stride2 * frame_h];
        for y in 0..frame_h {
            for x in 0..frame_w {
                frame2[y * stride2 + x * 2] = frame1[y * stride1 + x];
            }
        }
        assert_eq!(
            qr_decode::decode_qr_from_luma_strided(&frame2, frame_w, frame_h, stride2, 2).as_deref(),
            Some(offer_180),
            "1280x720 ECC L 180B QR (pixel_stride=2) failed"
        );
    }

    #[test]
    fn mobile_owlpeer_host_serves_e2ee_file_ops_and_rejects_traversal() {
        let base = std::env::temp_dir().join(format!("owl-mobile-host-{}", std::process::id()));
        let primary = base.join("emulated0");
        let otg = base.join("usb_otg");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(primary.join("DCIM")).unwrap();
        std::fs::create_dir_all(&otg).unwrap();
        std::fs::write(primary.join("DCIM/photo.jpg"), b"JPEGDATA").unwrap();

        let host_seed = [0x42u8; 32];
        let client_seed = [0x99u8; 32];
        let host_sk = ed25519_dalek::SigningKey::from_bytes(&host_seed);
        let host_pub = host_sk.verifying_key().to_bytes();
        let client_sk = ed25519_dalek::SigningKey::from_bytes(&client_seed);
        let client_pub = client_sk.verifying_key().to_bytes();

        let b64 = |b: &[u8]| base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(b);
        let cfg = json!({
            "seedB64": b64(&host_seed),
            "name": "测试 Android 手机",
            "port": 0,
            "primaryRoot": primary.to_string_lossy(),
            "extraRoots": [{ "name": "外接 U 盘", "path": otg.to_string_lossy() }],
            "authorizedPubs": [b64(&client_pub)]
        });
        // Pick an ephemeral port by binding port 0 (pass non-zero unused port via probe)
        let probe = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let free_port = probe.local_addr().unwrap().port();
        drop(probe);
        let mut cfg_obj = cfg;
        cfg_obj["port"] = json!(free_port);

        let started = peer_host::start_peer_host(&cfg_obj.to_string());
        assert_eq!(started["ok"], true, "{started}");
        let port = started["port"].as_u64().unwrap() as u16;
        assert_eq!(started["hostId"].as_str().unwrap(), peer_host::host_id_for(&host_pub));

        let (info, root_items, downloaded) =
            peer_host::test_client_roundtrip(port, client_seed, host_pub).unwrap();
        assert_eq!(info["name"], "测试 Android 手机");
        assert!(root_items.iter().any(|i| i["name"] == "本机存储"));
        assert!(root_items.iter().any(|i| i["name"] == "外接 U 盘"));
        assert_eq!(downloaded, b"OwlCommander-Bidirectional-E2EE-Payload-2026");

        let _ = peer_host::stop_peer_host();
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn udp_lan_discovery_collects_and_deduplicates_host_replies() {
        let host_sock = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
        let host_addr = host_sock.local_addr().unwrap();
        host_sock
            .set_read_timeout(Some(std::time::Duration::from_secs(2)))
            .unwrap();

        let responder = std::thread::spawn(move || {
            let mut buf = [0u8; 1024];
            if let Ok((n, src)) = host_sock.recv_from(&mut buf)
                && let Ok(req) = serde_json::from_slice::<serde_json::Value>(&buf[..n])
                && req["t"] == "owlpeer_discover_v1"
            {
                let reply = json!({
                    "t": "owlpeer_here_v1",
                    "nonce": req["nonce"],
                    "hostId": "owl_LanDeskHost0001",
                    "name": "VILLA-PC",
                    "pub": "m0ckLanPcPublicKeyBase64urlAAAAAAAAAAAAAAAA",
                    "port": 19427,
                    "direct": ["192.168.1.102:19427"]
                });
                let _ = host_sock.send_to(&serde_json::to_vec(&reply).unwrap(), src);
            }
        });

        let out = fs_net::discover_lan_peers_to(&[host_addr], 600);
        responder.join().unwrap();
        assert_eq!(out["ok"], true, "{out}");
        let peers = out["peers"].as_array().unwrap();
        assert_eq!(peers.len(), 1, "{out}");
        assert_eq!(peers[0]["hostId"], "owl_LanDeskHost0001");
        assert_eq!(peers[0]["name"], "VILLA-PC");
        assert_eq!(peers[0]["port"], 19427);
    }
}
