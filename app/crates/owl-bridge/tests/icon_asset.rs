//! Guards the PE icon embedded into `owl-bridge.exe` (and the reference asset
//! for the packaged app icon) against the "opaque black box" regression: a
//! 32-bit frame whose 1-bit AND mask is all zeros renders as a solid square on
//! Windows' mask-based icon paths even though its alpha channel is transparent.

const ICO: &[u8] = include_bytes!("../assets/owl-logo.ico");
const MASK_ALPHA_THRESHOLD: u8 = 128;

fn u16_at(b: &[u8], o: usize) -> u16 {
    u16::from_le_bytes([b[o], b[o + 1]])
}

fn u32_at(b: &[u8], o: usize) -> u32 {
    u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]])
}

struct Frame<'a> {
    size: u32,
    bpp: u16,
    data: &'a [u8],
}

fn frames() -> Vec<Frame<'static>> {
    assert_eq!(u16_at(ICO, 0), 0, "reserved");
    assert_eq!(u16_at(ICO, 2), 1, "type must be ICON");
    let count = usize::from(u16_at(ICO, 4));
    (0..count)
        .map(|i| {
            let e = 6 + 16 * i;
            let dim = |v: u8| if v == 0 { 256 } else { u32::from(v) };
            let (w, h) = (dim(ICO[e]), dim(ICO[e + 1]));
            assert_eq!(w, h, "frames must be square");
            let len = u32_at(ICO, e + 8) as usize;
            let off = u32_at(ICO, e + 12) as usize;
            Frame {
                size: w,
                bpp: u16_at(ICO, e + 6),
                data: &ICO[off..off + len],
            }
        })
        .collect()
}

#[test]
fn owl_icon_has_required_sizes_and_only_32bit_frames() {
    let frames = frames();
    let sizes: Vec<u32> = frames.iter().map(|f| f.size).collect();
    for required in [16, 20, 24, 32, 40, 48, 64, 256] {
        assert!(sizes.contains(&required), "missing {required}px frame");
    }
    for f in &frames {
        assert_eq!(f.bpp, 32, "{}px frame must be 32-bit ARGB", f.size);
    }
    let big = frames.iter().find(|f| f.size == 256).unwrap();
    assert!(
        big.data.starts_with(b"\x89PNG\r\n\x1a\n"),
        "256px must be PNG"
    );
}

#[test]
fn owl_icon_bmp_frames_have_alpha_consistent_and_mask_and_clean_transparent_rgb() {
    for f in frames().iter().filter(|f| !f.data.starts_with(b"\x89PNG")) {
        let n = f.size as usize;
        let d = f.data;
        assert_eq!(u32_at(d, 0), 40, "BITMAPINFOHEADER");
        assert_eq!(u32_at(d, 4) as usize, n);
        assert_eq!(u32_at(d, 8) as usize, n * 2, "height covers XOR + AND");
        assert_eq!(u16_at(d, 14), 32);
        assert_eq!(u32_at(d, 16), 0, "BI_RGB");
        let xor = &d[40..40 + n * n * 4];
        let stride = n.div_ceil(32) * 4;
        let and = &d[40 + n * n * 4..40 + n * n * 4 + stride * n];

        let mut transparent = 0usize;
        for row in 0..n {
            for col in 0..n {
                let px = &xor[(row * n + col) * 4..(row * n + col) * 4 + 4];
                let alpha = px[3];
                let mask_bit = and[row * stride + col / 8] & (0x80 >> (col % 8)) != 0;
                assert_eq!(
                    mask_bit,
                    alpha < MASK_ALPHA_THRESHOLD,
                    "{n}px AND mask disagrees with alpha at ({col},{row})"
                );
                if alpha == 0 {
                    transparent += 1;
                    assert_eq!(&px[..3], &[0, 0, 0], "{n}px transparent pixel has RGB");
                }
            }
        }
        assert!(
            transparent > n * n / 10,
            "{n}px frame must have a transparent background"
        );
        // Corners are background, never an opaque backing box.
        for (r, c) in [(0, 0), (0, n - 1), (n - 1, 0), (n - 1, n - 1)] {
            assert_eq!(
                xor[(r * n + c) * 4 + 3],
                0,
                "{n}px corner must be transparent"
            );
        }
    }
}
