"""Generate a Windows-correct multi-size OwlCommander .ico from a transparent PNG.

Usage:
    python -I scripts/generate-owl-ico.py <source.png> <out.ico>

Why this exists (see docs/decisions/0060-v0.2.1-native-runner-icon-window-audit.md):
Windows renders icons through two paths. The alpha path uses the 32-bit BGRA
XOR bitmap; the legacy/mask path (some shell, shortcut-overlay, icon-cache and
`CopyImage`/DDB conversions) uses only the 1-bit AND mask. An icon whose AND
mask is all zeros ("opaque everywhere") with black RGB in transparent pixels
therefore shows a solid black square behind the artwork on that path.

This generator writes:
  * 16, 20, 24, 32, 40, 48, 64 px frames as 32-bit BI_RGB DIBs with a real AND
    mask derived from alpha (alpha < 128 -> transparent bit set), and
  * a 256 px frame as PNG (the documented Vista+ format for 256 px),
with premultiplied-alpha downscaling (no dark/bright fringes) and RGB forced to
zero wherever alpha is zero. Requires Pillow; reads only the source PNG.
"""

import io
import struct
import sys

from PIL import Image

BMP_SIZES = (16, 20, 24, 32, 40, 48, 64)
PNG_SIZES = (256,)
MASK_ALPHA_THRESHOLD = 128


def resample(src: Image.Image, size: int) -> Image.Image:
    # Resample in premultiplied space so transparent pixels never bleed colour.
    img = src.convert("RGBa").resize((size, size), Image.LANCZOS).convert("RGBA")
    px = img.load()
    for y in range(size):
        for x in range(size):
            r, g, b, a = px[x, y]
            if a == 0 and (r or g or b):
                px[x, y] = (0, 0, 0, 0)
    return img


def bmp_frame(img: Image.Image) -> bytes:
    w, h = img.size
    px = img.load()
    header = struct.pack("<IiiHHIIiiII", 40, w, h * 2, 1, 32, 0, 0, 0, 0, 0, 0)
    xor = bytearray()
    for y in range(h - 1, -1, -1):  # bottom-up
        for x in range(w):
            r, g, b, a = px[x, y]
            xor += bytes((b, g, r, a))
    stride = ((w + 31) // 32) * 4
    mask = bytearray()
    for y in range(h - 1, -1, -1):
        row = bytearray(stride)
        for x in range(w):
            if px[x, y][3] < MASK_ALPHA_THRESHOLD:
                row[x // 8] |= 0x80 >> (x % 8)
        mask += row
    return header + bytes(xor) + bytes(mask)


def png_frame(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def main(src_path: str, out_path: str) -> None:
    src = Image.open(src_path)
    src.load()
    if src.mode != "RGBA":
        src = src.convert("RGBA")
    if src.width != src.height or src.width < 256:
        raise SystemExit("source must be a square RGBA PNG of at least 256x256")

    frames = [(s, bmp_frame(resample(src, s))) for s in BMP_SIZES]
    frames += [(s, png_frame(resample(src, s))) for s in PNG_SIZES]

    out = bytearray(struct.pack("<HHH", 0, 1, len(frames)))
    offset = 6 + 16 * len(frames)
    for size, data in frames:
        dim = 0 if size >= 256 else size
        out += struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(data), offset)
        offset += len(data)
    for _, data in frames:
        out += data
    with open(out_path, "wb") as f:
        f.write(out)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    main(sys.argv[1], sys.argv[2])
