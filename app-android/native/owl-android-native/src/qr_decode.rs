use image::GrayImage;
use image::imageops::FilterType;
use serde_json::{Value, json};
use std::path::Path;

fn try_decode_gray(gray: &GrayImage) -> Option<String> {
    let mut prepared = rqrr::PreparedImage::prepare(gray.clone());
    let grids = prepared.detect_grids();
    for grid in grids {
        if let Ok((_meta, content)) = grid.decode() {
            let trimmed = content.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

/// Decodes a QR code directly from a Camera2 `YUV_420_888` luminance (`Y`) plane
/// (`planes[0]`) with arbitrary `row_stride >= width` and `pixel_stride >= 1`,
/// using zero JPEG/RGB decoding and zero intermediate `GrayImage` copy.
///
/// Runs a fast 3-tier scan (Full Frame -> Center 65% -> Center 45% close-up)
/// so both medium-distance and close-up LCD screen QR codes decode reliably.
#[allow(dead_code)]
pub fn decode_qr_from_luma_strided(
    y_plane: &[u8],
    width: usize,
    height: usize,
    row_stride: usize,
    pixel_stride: usize,
) -> Option<String> {
    let pstride = pixel_stride.max(1);
    if width < 32 || height < 32 {
        return None;
    }
    let min_row_bytes = (width - 1).checked_mul(pstride)?.checked_add(1)?;
    if row_stride < min_row_bytes {
        return None;
    }
    let min_needed = (height - 1)
        .checked_mul(row_stride)?
        .checked_add(min_row_bytes)?;
    if y_plane.len() < min_needed {
        return None;
    }

    let decode_window = |ox: usize, oy: usize, w: usize, h: usize| -> Option<String> {
        let mut prepared = rqrr::PreparedImage::prepare_from_greyscale(w, h, |x, y| {
            y_plane[(oy + y) * row_stride + (ox + x) * pstride]
        });
        for grid in prepared.detect_grids() {
            if let Ok((_meta, content)) = grid.decode() {
                let trimmed = content.trim();
                if !trimmed.is_empty() {
                    return Some(trimmed.to_string());
                }
            }
        }
        None
    };

    // 1. Full-frame pass
    if let Some(found) = decode_window(0, 0, width, height) {
        return Some(found);
    }

    // 2. Center 65% crop pass (resilient against bright LCD monitor borders)
    if width >= 200 && height >= 200 {
        let cw = (width * 65) / 100;
        let ch = (height * 65) / 100;
        let ox = (width - cw) / 2;
        let oy = (height - ch) / 2;
        if let Some(found) = decode_window(ox, oy, cw, ch) {
            return Some(found);
        }
    }

    // 3. Center 45% close-up crop pass (when phone is held farther from a desktop QR)
    if width >= 360 && height >= 360 {
        let cw = (width * 45) / 100;
        let ch = (height * 45) / 100;
        let ox = (width - cw) / 2;
        let oy = (height - ch) / 2;
        if let Some(found) = decode_window(ox, oy, cw, ch) {
            return Some(found);
        }
    }

    None
}

/// Convenience wrapper for contiguous (`pixel_stride == 1`) Camera2 Y-plane buffers.
#[allow(dead_code)]
pub fn decode_qr_from_luma(
    y_plane: &[u8],
    width: usize,
    height: usize,
    row_stride: usize,
) -> Option<String> {
    decode_qr_from_luma_strided(y_plane, width, height, row_stride, 1)
}

pub fn decode_qr_from_gray(gray: &GrayImage) -> Option<String> {
    // 1. Direct pass (downscale huge phone camera photos first for speed & noise resilience)
    let (w, h) = gray.dimensions();
    let max_dim = w.max(h);
    let working = if max_dim > 1440 {
        let scale = 1440.0 / (max_dim as f64);
        let nw = ((w as f64) * scale).round().max(120.0) as u32;
        let nh = ((h as f64) * scale).round().max(120.0) as u32;
        image::imageops::resize(gray, nw, nh, FilterType::Triangle)
    } else {
        gray.clone()
    };

    if let Some(found) = try_decode_gray(&working) {
        return Some(found);
    }

    // 2. Center 65% crop pass (helps when phone camera photographs a PC monitor from a distance)
    let (ww, wh) = working.dimensions();
    if ww >= 240 && wh >= 240 {
        let cw = (ww * 65) / 100;
        let ch = (wh * 65) / 100;
        let cx = (ww - cw) / 2;
        let cy = (wh - ch) / 2;
        let cropped = image::imageops::crop_imm(&working, cx, cy, cw, ch).to_image();
        if let Some(found) = try_decode_gray(&cropped) {
            return Some(found);
        }
    }

    // 3. Original resolution fallback if we downscaled earlier
    if max_dim > 1440
        && max_dim <= 3200
        && let Some(found) = try_decode_gray(gray)
    {
        return Some(found);
    }

    None
}

pub fn decode_qr_from_image(raw_path: &str) -> Value {
    let clean = raw_path
        .trim()
        .strip_prefix("file://")
        .unwrap_or(raw_path.trim());
    let path = Path::new(clean);
    if !path.is_file() {
        return json!({ "ok": false, "error": format!("image file not found: {clean}") });
    }
    let dyn_img = match image::open(path) {
        Ok(img) => img,
        Err(err) => return json!({ "ok": false, "error": format!("decode image failed: {err}") }),
    };
    let gray = dyn_img.to_luma8();
    match decode_qr_from_gray(&gray) {
        Some(text) => json!({ "ok": true, "text": text }),
        None => json!({ "ok": false, "error": "未在图片中识别到清晰的二维码" }),
    }
}
