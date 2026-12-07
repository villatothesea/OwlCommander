#!/usr/bin/env python3
"""
Injects standard Android storage <uses-permission> elements into an APK's
binary AndroidManifest.xml (AXML) without shifting any existing StringPool or
ResourceMap indices, then writes an unsigned APK ready for zipalign + apksigner.
"""

from __future__ import annotations

import struct
import sys
import zipfile
from pathlib import Path

RES_STRING_POOL_TYPE = 0x0001
RES_XML_TYPE = 0x0003
RES_XML_START_ELEMENT_TYPE = 0x0102
RES_XML_END_ELEMENT_TYPE = 0x0103
RES_XML_RESOURCE_MAP_TYPE = 0x0180
UTF8_FLAG = 1 << 8
TYPE_STRING = 0x03

DEFAULT_PERMISSIONS = [
    "android.permission.MANAGE_EXTERNAL_STORAGE",
    "android.permission.READ_EXTERNAL_STORAGE",
    "android.permission.WRITE_EXTERNAL_STORAGE",
    "android.permission.READ_MEDIA_IMAGES",
    "android.permission.READ_MEDIA_VIDEO",
    "android.permission.READ_MEDIA_AUDIO",
    "android.permission.REQUEST_INSTALL_PACKAGES",
    "android.permission.CAMERA",
]


def _read_utf8_len(buf: bytes, pos: int) -> tuple[int, int]:
    first = buf[pos]
    pos += 1
    if first & 0x80:
        second = buf[pos]
        pos += 1
        return ((first & 0x7F) << 8) | second, pos
    return first, pos


def _encode_utf8_len(val: int) -> bytes:
    if val >= 0x80:
        return bytes([0x80 | ((val >> 8) & 0x7F), val & 0xFF])
    return bytes([val])


def _read_utf16_len(buf: bytes, pos: int) -> tuple[int, int]:
    (first,) = struct.unpack_from("<H", buf, pos)
    pos += 2
    if first & 0x8000:
        (second,) = struct.unpack_from("<H", buf, pos)
        pos += 2
        return ((first & 0x7FFF) << 16) | second, pos
    return first, pos


def _encode_utf16_len(val: int) -> bytes:
    if val >= 0x8000:
        return struct.pack("<HH", 0x8000 | ((val >> 16) & 0x7FFF), val & 0xFFFF)
    return struct.pack("<H", val)


def parse_string_pool(chunk: bytes) -> tuple[list[str], int, bytes]:
    chunk_type, header_size, chunk_size = struct.unpack_from("<HHI", chunk, 0)
    assert chunk_type == RES_STRING_POOL_TYPE
    string_count, style_count, flags, strings_start, styles_start = struct.unpack_from(
        "<IIIII", chunk, 8
    )
    is_utf8 = bool(flags & UTF8_FLAG)

    offsets = [
        struct.unpack_from("<I", chunk, header_size + i * 4)[0]
        for i in range(string_count)
    ]

    strings: list[str] = []
    for off in offsets:
        pos = strings_start + off
        if is_utf8:
            _char_len, pos = _read_utf8_len(chunk, pos)
            byte_len, pos = _read_utf8_len(chunk, pos)
            raw = chunk[pos : pos + byte_len]
            strings.append(raw.decode("utf-8"))
        else:
            char_len, pos = _read_utf16_len(chunk, pos)
            raw = chunk[pos : pos + char_len * 2]
            strings.append(raw.decode("utf-16-le"))

    styles_tail = chunk[styles_start:] if (style_count > 0 and styles_start > 0) else b""
    return strings, flags, styles_tail


def build_string_pool(strings: list[str], flags: int, styles_tail: bytes) -> bytes:
    if styles_tail:
        raise ValueError("Styled string pools in AndroidManifest.xml are not expected")
    is_utf8 = bool(flags & UTF8_FLAG)
    header_size = 28
    offsets: list[int] = []
    data_parts: list[bytes] = []
    cursor = 0

    for s in strings:
        offsets.append(cursor)
        if is_utf8:
            encoded = s.encode("utf-8")
            entry = _encode_utf8_len(len(s)) + _encode_utf8_len(len(encoded)) + encoded + b"\x00"
        else:
            encoded = s.encode("utf-16-le")
            entry = _encode_utf16_len(len(encoded) // 2) + encoded + b"\x00\x00"
        data_parts.append(entry)
        cursor += len(entry)

    string_data = b"".join(data_parts)
    pad_len = (4 - (len(string_data) % 4)) % 4
    string_data += b"\x00" * pad_len

    strings_start = header_size + len(strings) * 4
    chunk_size = strings_start + len(string_data)

    header = struct.pack(
        "<HHIIIIII",
        RES_STRING_POOL_TYPE,
        header_size,
        chunk_size,
        len(strings),
        0,  # styleCount
        flags,
        strings_start,
        0,  # stylesStart
    )
    offset_table = struct.pack(f"<{len(offsets)}I", *offsets)
    return header + offset_table + string_data


def inject_permissions_axml(axml: bytes, permissions: list[str]) -> bytes:
    root_type, root_hdr, root_size = struct.unpack_from("<HHI", axml, 0)
    if root_type != RES_XML_TYPE:
        raise ValueError(f"Not an AXML file (root chunk 0x{root_type:04x})")

    # Split top-level chunks inside RES_XML_TYPE
    chunks: list[tuple[int, bytes]] = []
    pos = root_hdr
    while pos < root_size:
        ctype, _chdr, csize = struct.unpack_from("<HHI", axml, pos)
        chunks.append((ctype, axml[pos : pos + csize]))
        pos += csize

    if not chunks or chunks[0][0] != RES_STRING_POOL_TYPE:
        raise ValueError("Missing RES_STRING_POOL_TYPE at start of AXML")

    strings, sp_flags, sp_styles = parse_string_pool(chunks[0][1])

    missing = [p for p in permissions if p not in strings]
    if not missing:
        return axml

    # Append new permission strings at the END so zero existing string indices shift
    perm_indices: list[int] = []
    for p in missing:
        perm_indices.append(len(strings))
        strings.append(p)

    new_sp_chunk = build_string_pool(strings, sp_flags, sp_styles)
    chunks[0] = (RES_STRING_POOL_TYPE, new_sp_chunk)

    # Locate an existing <uses-permission android:name="..."/> START + END pair as exact template
    uses_perm_str_idx = strings.index("uses-permission")
    insert_after_idx = -1
    template_start: bytes | None = None
    template_end: bytes | None = None

    for idx in range(1, len(chunks) - 1):
        ctype, cbytes = chunks[idx]
        if ctype != RES_XML_START_ELEMENT_TYPE:
            continue
        # ResXMLTree_node (16 bytes): type(2), hdr(2), size(4), line(4), comment(4)
        # ResXMLTree_attrExt starts at offset 16: ns(4), name(4), attrStart(2), attrSize(2), attrCount(2)
        _ns, elem_name_idx, attr_start, attr_size, attr_count = struct.unpack_from(
            "<IIHHH", cbytes, 16
        )
        if elem_name_idx == uses_perm_str_idx and attr_count == 1:
            next_type, next_bytes = chunks[idx + 1]
            if next_type == RES_XML_END_ELEMENT_TYPE:
                template_start = cbytes
                template_end = next_bytes
                insert_after_idx = idx + 1
                break

    if template_start is None or template_end is None or insert_after_idx < 0:
        raise ValueError("Could not find existing <uses-permission> template node in AndroidManifest.xml")

    # Build cloned START + END chunks for each new permission
    _ns, _name, attr_start, attr_size, _attr_count = struct.unpack_from("<IIHHH", template_start, 16)
    attr_off = 16 + attr_start
    injected_chunks: list[tuple[int, bytes]] = []

    for str_idx in perm_indices:
        sb = bytearray(template_start)
        # ResXMLTree_attribute (20 bytes):
        #   ns(4), name(4), rawValue(4), Res_value { size(2)=8, res0(1)=0, dataType(1)=3, data(4) }
        struct.pack_into("<I", sb, attr_off + 8, str_idx)  # rawValue
        struct.pack_into("<HBB", sb, attr_off + 12, 8, 0, TYPE_STRING)
        struct.pack_into("<I", sb, attr_off + 16, str_idx)  # typedValue.data
        injected_chunks.append((RES_XML_START_ELEMENT_TYPE, bytes(sb)))
        injected_chunks.append((RES_XML_END_ELEMENT_TYPE, template_end))

    final_chunks = chunks[: insert_after_idx + 1] + injected_chunks + chunks[insert_after_idx + 1 :]
    body = b"".join(cbytes for _, cbytes in final_chunks)
    new_root = struct.pack("<HHI", RES_XML_TYPE, root_hdr, root_hdr + len(body)) + body
    return new_root


def patch_apk(
    src_apk: Path,
    dst_apk: Path,
    permissions: list[str],
    strip_arm32: bool = False,
    extra_dex: Path | None = None,
) -> str | None:
    injected_dex_name: str | None = None
    with zipfile.ZipFile(src_apk, "r") as zin:
        manifest_raw = zin.read("AndroidManifest.xml")
        patched_manifest = inject_permissions_axml(manifest_raw, permissions)

        existing_names = set(zin.namelist())
        dex_compress_type = zipfile.ZIP_DEFLATED
        if "classes.dex" in existing_names:
            dex_compress_type = zin.getinfo("classes.dex").compress_type

        with zipfile.ZipFile(dst_apk, "w") as zout:
            for item in zin.infolist():
                # Strip previous APK signature block files before re-signing
                if item.filename.startswith("META-INF/"):
                    continue
                if strip_arm32 and item.filename.startswith("lib/armeabi-v7a/"):
                    continue
                data = patched_manifest if item.filename == "AndroidManifest.xml" else zin.read(item.filename)
                zi = zipfile.ZipInfo(item.filename, date_time=item.date_time)
                zi.compress_type = item.compress_type
                zi.external_attr = item.external_attr
                zi.flag_bits = item.flag_bits
                zout.writestr(zi, data, compress_type=item.compress_type)

            if extra_dex is not None and extra_dex.is_file():
                idx = 2
                while f"classes{idx}.dex" in existing_names:
                    idx += 1
                injected_dex_name = f"classes{idx}.dex"
                dex_bytes = extra_dex.read_bytes()
                zi = zipfile.ZipInfo(injected_dex_name, date_time=(2026, 1, 1, 0, 0, 0))
                zi.compress_type = dex_compress_type
                zout.writestr(zi, dex_bytes, compress_type=dex_compress_type)
    return injected_dex_name


def main() -> int:
    raw = sys.argv[1:]
    strip_arm32 = False
    extra_dex: Path | None = None
    pos: list[str] = []
    i = 0
    while i < len(raw):
        if raw[i] == "--strip-arm32":
            strip_arm32 = True
            i += 1
        elif raw[i] == "--extra-dex" and i + 1 < len(raw):
            extra_dex = Path(raw[i + 1])
            i += 2
        else:
            pos.append(raw[i])
            i += 1

    if len(pos) < 2:
        print(
            "Usage: inject_apk_permissions.py <input.apk> <output_unsigned.apk> [--strip-arm32] [--extra-dex <classes2.dex>]",
            file=sys.stderr,
        )
        return 2
    src = Path(pos[0])
    dst = Path(pos[1])
    dex_name = patch_apk(src, dst, DEFAULT_PERMISSIONS, strip_arm32=strip_arm32, extra_dex=extra_dex)
    extra = " (arm64-v8a only, stripped armeabi-v7a)" if strip_arm32 else ""
    dex_note = f" + embedded {dex_name}" if dex_name else ""
    print(f"Injected {len(DEFAULT_PERMISSIONS)} permissions into {dst}{extra}{dex_note}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
