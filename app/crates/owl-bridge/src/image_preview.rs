//! Bounded image previews (roadmap v0.2.02 item 7, ADR 0075 §1).
//!
//! Small images in browser-native formats are inlined verbatim as a `data:`
//! URI. Everything else — images above the inline cap and formats the UI
//! cannot decode (`avif`, `heic`, `tiff`, `jxr`, `dds`, …) — is decoded with
//! the Windows Imaging Component (WIC), downsampled to at most
//! [`PREVIEW_MAX_EDGE`] pixels on the long edge, and re-encoded as JPEG (or PNG
//! when the source pixel format carries alpha). The original file is never
//! modified; this module only reads.
//!
//! WIC is free-threaded, so this runs on the calling worker thread with its
//! own COM initialisation scope; no interface pointer leaves the call.

use base64::Engine as _;

/// Largest source that is inlined byte-for-byte as a `data:` URI.
pub const MAX_INLINE_IMAGE_BYTES: u64 = 6 * 1024 * 1024;
/// Long-edge bound of a downsampled preview, in pixels.
pub const PREVIEW_MAX_EDGE: u32 = 2048;
/// Sources above this size are not decoded at all (protects memory/latency).
pub const MAX_DECODE_SOURCE_BYTES: u64 = 512 * 1024 * 1024;
/// Archive image entries are read into memory up to this size.
pub const MAX_ARCHIVE_IMAGE_BYTES: usize = 64 * 1024 * 1024;

/// How an image extension can be previewed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImageFormat {
    /// The UI decodes it natively; inline when small, WIC-downsample when big.
    Native(&'static str),
    /// Vector image: inline only (WIC cannot rasterise SVG).
    Svg,
    /// Only WIC (with the installed codec) can decode it; always transcoded.
    WicOnly,
}

pub fn classify_image_ext(ext: &str) -> Option<ImageFormat> {
    let ext = ext.to_ascii_lowercase();
    Some(match ext.as_str() {
        "png" => ImageFormat::Native("image/png"),
        "jpg" | "jpeg" | "jfif" | "jpe" => ImageFormat::Native("image/jpeg"),
        "gif" => ImageFormat::Native("image/gif"),
        "webp" => ImageFormat::Native("image/webp"),
        "bmp" | "dib" => ImageFormat::Native("image/bmp"),
        "ico" => ImageFormat::Native("image/x-icon"),
        "svg" => ImageFormat::Svg,
        "avif" | "heic" | "heif" | "tif" | "tiff" | "jxr" | "wdp" | "hdp" | "dds" | "cur"
        | "jxl" => ImageFormat::WicOnly,
        _ => return None,
    })
}

/// A downsampled preview ready for the UI.
#[derive(Debug, Clone)]
pub struct Thumbnail {
    pub data_uri: String,
    pub src_width: u32,
    pub src_height: u32,
    pub width: u32,
    pub height: u32,
}

/// Fit `(w, h)` inside a `max_edge` square, preserving aspect ratio and never
/// upscaling. Both results are at least 1.
pub fn fit_within(w: u32, h: u32, max_edge: u32) -> (u32, u32) {
    if w == 0 || h == 0 {
        return (w.max(1), h.max(1));
    }
    let long = w.max(h);
    if long <= max_edge {
        return (w, h);
    }
    let scale = max_edge as f64 / long as f64;
    let sw = ((w as f64 * scale).round() as u32).clamp(1, max_edge);
    let sh = ((h as f64 * scale).round() as u32).clamp(1, max_edge);
    (sw, sh)
}

pub fn inline_data_uri(mime: &str, raw: &[u8]) -> String {
    format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(raw)
    )
}

/// Human-readable reason shown under a downsampled preview.
pub fn downscale_message(t: &Thumbnail, reason: &str) -> String {
    format!(
        "{reason} — showing a {}×{} preview of the {}×{} original",
        t.width, t.height, t.src_width, t.src_height
    )
}

#[cfg(windows)]
pub use wic::{thumbnail_from_bytes, thumbnail_from_file};

#[cfg(not(windows))]
pub fn thumbnail_from_file(_path: &std::path::Path, _max_edge: u32) -> anyhow::Result<Thumbnail> {
    anyhow::bail!("Image decoding requires Windows Imaging Component")
}

#[cfg(not(windows))]
pub fn thumbnail_from_bytes(_bytes: &[u8], _max_edge: u32) -> anyhow::Result<Thumbnail> {
    anyhow::bail!("Image decoding requires Windows Imaging Component")
}

#[cfg(windows)]
#[allow(unsafe_code)]
mod wic {
    use super::{Thumbnail, fit_within, inline_data_uri};
    use anyhow::{Context as _, Result, bail};
    use std::path::Path;
    use windows::Win32::Foundation::{GENERIC_READ, HGLOBAL, RPC_E_CHANGED_MODE};
    use windows::Win32::Graphics::Imaging::{
        CLSID_WICImagingFactory, GUID_ContainerFormatJpeg, GUID_ContainerFormatPng,
        GUID_WICPixelFormat24bppBGR, GUID_WICPixelFormat32bppBGRA, IWICBitmapDecoder,
        IWICBitmapSource, IWICImagingFactory, IWICPixelFormatInfo2, WICBitmapDitherTypeNone,
        WICBitmapEncoderNoCache, WICBitmapInterpolationModeFant, WICBitmapPaletteTypeCustom,
        WICDecodeMetadataCacheOnDemand,
    };
    use windows::Win32::System::Com::StructuredStorage::CreateStreamOnHGlobal;
    use windows::Win32::System::Com::{
        CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx,
        CoUninitialize, IStream, STATFLAG_NONAME, STATSTG, STREAM_SEEK_SET,
    };
    use windows_core::{HSTRING, Interface as _};

    /// Balanced COM init for this call. A thread that is already an STA keeps
    /// its apartment (`RPC_E_CHANGED_MODE`) — WIC works in either.
    struct ComScope(bool);
    impl ComScope {
        fn enter() -> Self {
            let hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
            if hr == RPC_E_CHANGED_MODE {
                ComScope(false)
            } else {
                ComScope(hr.is_ok())
            }
        }
    }
    impl Drop for ComScope {
        fn drop(&mut self) {
            if self.0 {
                unsafe { CoUninitialize() };
            }
        }
    }

    fn factory() -> Result<IWICImagingFactory> {
        unsafe { CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER) }
            .context("WIC imaging factory is unavailable")
    }

    pub fn thumbnail_from_file(path: &Path, max_edge: u32) -> Result<Thumbnail> {
        let _com = ComScope::enter();
        let f = factory()?;
        let wide = HSTRING::from(path.as_os_str());
        let decoder = unsafe {
            f.CreateDecoderFromFilename(&wide, None, GENERIC_READ, WICDecodeMetadataCacheOnDemand)
        }
        .context("No installed Windows codec can decode this image")?;
        encode_preview(&f, &decoder, max_edge)
    }

    pub fn thumbnail_from_bytes(bytes: &[u8], max_edge: u32) -> Result<Thumbnail> {
        let _com = ComScope::enter();
        let f = factory()?;
        let stream = unsafe { f.CreateStream() }?;
        unsafe { stream.InitializeFromMemory(bytes) }?;
        let decoder = unsafe {
            f.CreateDecoderFromStream(&stream, std::ptr::null(), WICDecodeMetadataCacheOnDemand)
        }
        .context("No installed Windows codec can decode this image")?;
        // `stream` borrows `bytes`; both outlive the whole encode below.
        encode_preview(&f, &decoder, max_edge)
    }

    fn has_alpha(f: &IWICImagingFactory, src: &IWICBitmapSource) -> bool {
        let Ok(fmt) = (unsafe { src.GetPixelFormat() }) else {
            return true;
        };
        let Ok(info) = (unsafe { f.CreateComponentInfo(&fmt) }) else {
            return true;
        };
        match info.cast::<IWICPixelFormatInfo2>() {
            Ok(info2) => unsafe { info2.SupportsTransparency() }
                .map(|b| b.as_bool())
                .unwrap_or(true),
            Err(_) => true,
        }
    }

    fn encode_preview(
        f: &IWICImagingFactory,
        decoder: &IWICBitmapDecoder,
        max_edge: u32,
    ) -> Result<Thumbnail> {
        let frame = unsafe { decoder.GetFrame(0) }.context("Image has no frames")?;
        let (mut sw, mut sh) = (0u32, 0u32);
        unsafe { frame.GetSize(&mut sw, &mut sh) }?;
        if sw == 0 || sh == 0 {
            bail!("Image has no pixels");
        }
        let src: IWICBitmapSource = frame.cast()?;
        let alpha = has_alpha(f, &src);
        let (tw, th) = fit_within(sw, sh, max_edge);

        let scaled: IWICBitmapSource = if (tw, th) != (sw, sh) {
            let scaler = unsafe { f.CreateBitmapScaler() }?;
            unsafe { scaler.Initialize(&src, tw, th, WICBitmapInterpolationModeFant) }?;
            scaler.cast()?
        } else {
            src
        };

        let (pixel_fmt, container, mime) = if alpha {
            (
                GUID_WICPixelFormat32bppBGRA,
                GUID_ContainerFormatPng,
                "image/png",
            )
        } else {
            (
                GUID_WICPixelFormat24bppBGR,
                GUID_ContainerFormatJpeg,
                "image/jpeg",
            )
        };
        let conv = unsafe { f.CreateFormatConverter() }?;
        unsafe {
            conv.Initialize(
                &scaled,
                &pixel_fmt,
                WICBitmapDitherTypeNone,
                None,
                0.0,
                WICBitmapPaletteTypeCustom,
            )
        }?;

        let out: IStream = unsafe { CreateStreamOnHGlobal(HGLOBAL::default(), true) }?;
        let encoder = unsafe { f.CreateEncoder(&container, std::ptr::null()) }?;
        unsafe { encoder.Initialize(&out, WICBitmapEncoderNoCache) }?;
        let mut frame_enc = None;
        unsafe { encoder.CreateNewFrame(&mut frame_enc, std::ptr::null_mut()) }?;
        let frame_enc = frame_enc.context("WIC encoder returned no frame")?;
        unsafe { frame_enc.Initialize(None) }?;
        unsafe { frame_enc.SetSize(tw, th) }?;
        let mut negotiated = pixel_fmt;
        unsafe { frame_enc.SetPixelFormat(&mut negotiated) }?;
        unsafe { frame_enc.WriteSource(&conv, std::ptr::null()) }?;
        unsafe { frame_enc.Commit() }?;
        unsafe { encoder.Commit() }?;

        let bytes = read_stream(&out)?;
        Ok(Thumbnail {
            data_uri: inline_data_uri(mime, &bytes),
            src_width: sw,
            src_height: sh,
            width: tw,
            height: th,
        })
    }

    fn read_stream(s: &IStream) -> Result<Vec<u8>> {
        let mut stat = STATSTG::default();
        unsafe { s.Stat(&mut stat, STATFLAG_NONAME) }?;
        let len = usize::try_from(stat.cbSize).context("encoded preview too large")?;
        unsafe { s.Seek(0, STREAM_SEEK_SET, None) }?;
        let mut buf = vec![0u8; len];
        let mut read_total = 0usize;
        while read_total < len {
            let mut got = 0u32;
            let chunk = (len - read_total).min(u32::MAX as usize) as u32;
            unsafe { s.Read(buf[read_total..].as_mut_ptr().cast(), chunk, Some(&mut got)) }.ok()?;
            if got == 0 {
                break;
            }
            read_total += got as usize;
        }
        buf.truncate(read_total);
        Ok(buf)
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// Minimal RGB PNG writer for fixtures (stored rows, filter 0).
    pub(crate) fn write_test_png(w: u32, h: u32, noisy: bool) -> Vec<u8> {
        use flate2::{Compression, write::ZlibEncoder};
        use std::io::Write as _;
        fn chunk(out: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
            out.extend_from_slice(&(data.len() as u32).to_be_bytes());
            let mut crc = crc32fast::Hasher::new();
            crc.update(kind);
            crc.update(data);
            out.extend_from_slice(kind);
            out.extend_from_slice(data);
            out.extend_from_slice(&crc.finalize().to_be_bytes());
        }
        let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
        let mut ihdr = Vec::new();
        ihdr.extend_from_slice(&w.to_be_bytes());
        ihdr.extend_from_slice(&h.to_be_bytes());
        ihdr.extend_from_slice(&[8, 2, 0, 0, 0]);
        chunk(&mut png, b"IHDR", &ihdr);
        let mut z = ZlibEncoder::new(Vec::new(), Compression::fast());
        let mut seed = 0x1234_5678u32;
        let mut row = vec![0u8; 1 + w as usize * 3];
        for y in 0..h {
            row[0] = 0;
            for x in 0..w as usize {
                let px = &mut row[1 + x * 3..1 + x * 3 + 3];
                if noisy {
                    for c in px.iter_mut() {
                        seed ^= seed << 13;
                        seed ^= seed >> 17;
                        seed ^= seed << 5;
                        *c = seed as u8;
                    }
                } else {
                    px.copy_from_slice(&[(x % 256) as u8, (y % 256) as u8, 128]);
                }
            }
            z.write_all(&row).unwrap();
        }
        chunk(&mut png, b"IDAT", &z.finish().unwrap());
        chunk(&mut png, b"IEND", &[]);
        png
    }

    #[test]
    fn classify_covers_native_vector_and_wic_formats() {
        assert_eq!(
            classify_image_ext("PNG"),
            Some(ImageFormat::Native("image/png"))
        );
        assert_eq!(
            classify_image_ext("jfif"),
            Some(ImageFormat::Native("image/jpeg"))
        );
        assert_eq!(classify_image_ext("svg"), Some(ImageFormat::Svg));
        for ext in ["avif", "heic", "tif", "tiff", "jxr", "dds"] {
            assert_eq!(classify_image_ext(ext), Some(ImageFormat::WicOnly), "{ext}");
        }
        assert_eq!(classify_image_ext("txt"), None);
    }

    #[test]
    fn fit_within_preserves_aspect_and_never_upscales() {
        assert_eq!(fit_within(3392, 5056, 2048), (1374, 2048));
        assert_eq!(fit_within(5056, 3392, 2048), (2048, 1374));
        assert_eq!(fit_within(800, 600, 2048), (800, 600));
        assert_eq!(fit_within(100_000, 1, 2048), (2048, 1));
        assert_eq!(fit_within(0, 0, 2048), (1, 1));
    }

    #[cfg(windows)]
    #[test]
    fn wic_downsamples_png_bytes_to_jpeg_preview() {
        let png = write_test_png(640, 320, false);
        let t = thumbnail_from_bytes(&png, 128).expect("WIC decodes PNG");
        assert_eq!((t.src_width, t.src_height), (640, 320));
        assert_eq!((t.width, t.height), (128, 64));
        assert!(t.data_uri.starts_with("data:image/jpeg;base64,"));
    }

    #[cfg(windows)]
    #[test]
    fn wic_rejects_garbage_bytes_with_a_reason() {
        let err = thumbnail_from_bytes(b"definitely not an image", 256).unwrap_err();
        assert!(format!("{err:#}").contains("codec"), "{err:#}");
    }
}
