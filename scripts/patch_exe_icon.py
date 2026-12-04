"""Replace the main icon group of a Windows executable with a .ico file.

Usage:
    python -I scripts/patch_exe_icon.py <exe> <icon.ico> [--group NAME_OR_ID]

Why (decision 0060): `nsh package` writes 32-bit icon frames whose 1-bit AND
masks are all zero, which render as a solid square on Windows' mask-based icon
paths. This swaps the executable's icon group for a correct .ico (for example
one made by scripts/generate-owl-ico.py) using the Win32 resource update API.

Behaviour:
  * Only resources that exist are deleted: the target RT_GROUP_ICON in each
    language it has, and the RT_ICON (id, language) pairs that group lists.
    Icons used by other groups are kept.
  * New frames take the lowest free RT_ICON ids; the group keeps its name and
    language(s). Without --group the first group (Explorer's icon) is used.
  * Executables with overlay data after the last section are refused, because
    UpdateResource drops/corrupts such data.
  * After EndUpdateResource the file is re-read and every frame is compared
    byte-for-byte with the .ico.
Windows only; Python standard library only (ctypes).
"""

import argparse
import ctypes
import struct
import sys
from ctypes import wintypes

RT_ICON = 3
RT_GROUP_ICON = 14
LOAD_LIBRARY_AS_DATAFILE = 0x00000002
LOAD_LIBRARY_AS_IMAGE_RESOURCE = 0x00000020

k32 = ctypes.WinDLL("kernel32", use_last_error=True)

LPVOID = ctypes.c_void_p
ENUMNAMEPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HMODULE, LPVOID, LPVOID, LPVOID)
ENUMLANGPROC = ctypes.WINFUNCTYPE(
    wintypes.BOOL, wintypes.HMODULE, LPVOID, LPVOID, wintypes.WORD, LPVOID
)

k32.LoadLibraryExW.argtypes = [wintypes.LPCWSTR, wintypes.HANDLE, wintypes.DWORD]
k32.LoadLibraryExW.restype = wintypes.HMODULE
k32.FreeLibrary.argtypes = [wintypes.HMODULE]
k32.EnumResourceNamesW.argtypes = [wintypes.HMODULE, LPVOID, ENUMNAMEPROC, LPVOID]
k32.EnumResourceLanguagesW.argtypes = [wintypes.HMODULE, LPVOID, LPVOID, ENUMLANGPROC, LPVOID]
k32.FindResourceExW.argtypes = [wintypes.HMODULE, LPVOID, LPVOID, wintypes.WORD]
k32.FindResourceExW.restype = wintypes.HANDLE
k32.LoadResource.argtypes = [wintypes.HMODULE, wintypes.HANDLE]
k32.LoadResource.restype = wintypes.HANDLE
k32.LockResource.argtypes = [wintypes.HANDLE]
k32.LockResource.restype = LPVOID
k32.SizeofResource.argtypes = [wintypes.HMODULE, wintypes.HANDLE]
k32.SizeofResource.restype = wintypes.DWORD
k32.BeginUpdateResourceW.argtypes = [wintypes.LPCWSTR, wintypes.BOOL]
k32.BeginUpdateResourceW.restype = wintypes.HANDLE
k32.UpdateResourceW.argtypes = [
    wintypes.HANDLE, LPVOID, LPVOID, wintypes.WORD, LPVOID, wintypes.DWORD,
]
k32.UpdateResourceW.restype = wintypes.BOOL
k32.EndUpdateResourceW.argtypes = [wintypes.HANDLE, wintypes.BOOL]
k32.EndUpdateResourceW.restype = wintypes.BOOL


def fail(msg):
    raise SystemExit(f"patch_exe_icon: {msg}")


def win_err(what):
    err = ctypes.get_last_error()
    fail(f"{what} failed: {ctypes.FormatError(err).strip()} ({err})")


def res_key(ptr):
    """A resource name/type pointer as an int id or a str name."""
    value = ptr or 0
    if value <= 0xFFFF:
        return int(value)
    return ctypes.wstring_at(value)


class ResName:
    """Keeps a resource name alive as an LPCWSTR-compatible pointer."""

    def __init__(self, key):
        self.key = key
        if isinstance(key, int):
            self._buf = None
            self.ptr = LPVOID(key)
        else:
            self._buf = ctypes.create_unicode_buffer(key)
            self.ptr = ctypes.cast(self._buf, LPVOID)


def read_ico(path):
    data = open(path, "rb").read()
    reserved, kind, count = struct.unpack_from("<HHH", data, 0)
    if reserved != 0 or kind != 1 or count == 0:
        fail(f"{path} is not an .ico file")
    frames = []
    for i in range(count):
        w, h, colors, res, planes, bpp, size, offset = struct.unpack_from(
            "<BBBBHHII", data, 6 + 16 * i
        )
        blob = data[offset:offset + size]
        if len(blob) != size:
            fail(f"{path}: frame {i} is truncated")
        frames.append((w, h, colors, res, planes, bpp, blob))
    return frames


def pe_overlay_bytes(path):
    data = open(path, "rb").read()
    if data[:2] != b"MZ":
        fail(f"{path} is not a PE file")
    pe = struct.unpack_from("<I", data, 0x3C)[0]
    if data[pe:pe + 4] != b"PE\0\0":
        fail(f"{path} has no PE header")
    sections = struct.unpack_from("<H", data, pe + 6)[0]
    opt_size = struct.unpack_from("<H", data, pe + 20)[0]
    table = pe + 24 + opt_size
    end = 0
    for i in range(sections):
        raw_size, raw_ptr = struct.unpack_from("<II", data, table + 40 * i + 16)
        end = max(end, raw_ptr + raw_size)
    # The certificate table (if any) legitimately sits after the sections.
    magic = struct.unpack_from("<H", data, pe + 24)[0]
    dd = pe + 24 + (96 if magic == 0x10B else 112)
    cert_off, cert_size = struct.unpack_from("<II", data, dd + 8 * 4)
    if cert_off:
        fail(f"{path} is Authenticode-signed; patch the icon before signing")
    return len(data) - end


class Module:
    def __init__(self, path):
        self.h = k32.LoadLibraryExW(
            path, None, LOAD_LIBRARY_AS_DATAFILE | LOAD_LIBRARY_AS_IMAGE_RESOURCE
        )
        if not self.h:
            win_err(f"LoadLibraryEx({path})")

    def close(self):
        if self.h:
            k32.FreeLibrary(self.h)
            self.h = None

    def names(self, rtype):
        out = []

        @ENUMNAMEPROC
        def cb(_h, _t, name, _l):
            out.append(res_key(name))
            return True

        k32.EnumResourceNamesW(self.h, LPVOID(rtype), cb, None)
        return out

    def langs(self, rtype, key):
        out = []
        name = ResName(key)

        @ENUMLANGPROC
        def cb(_h, _t, _n, lang, _l):
            out.append(int(lang))
            return True

        k32.EnumResourceLanguagesW(self.h, LPVOID(rtype), name.ptr, cb, None)
        return out

    def data(self, rtype, key, lang):
        name = ResName(key)
        hres = k32.FindResourceExW(self.h, LPVOID(rtype), name.ptr, lang)
        if not hres:
            return None
        size = k32.SizeofResource(self.h, hres)
        ptr = k32.LockResource(k32.LoadResource(self.h, hres))
        return ctypes.string_at(ptr, size)


def group_icon_ids(blob):
    _, _, count = struct.unpack_from("<HHH", blob, 0)
    return [struct.unpack_from("<H", blob, 6 + 14 * i + 12)[0] for i in range(count)]


def parse_group_arg(value):
    if value is None:
        return None
    return int(value) if value.isdigit() else value


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("exe")
    ap.add_argument("ico")
    ap.add_argument("--group", help="RT_GROUP_ICON name or id (default: the first)")
    args = ap.parse_args()

    frames = read_ico(args.ico)
    overlay = pe_overlay_bytes(args.exe)
    if overlay > 0:
        fail(f"{args.exe} has {overlay} bytes of overlay data; refusing to patch")

    mod = Module(args.exe)
    try:
        groups = mod.names(RT_GROUP_ICON)
        if not groups:
            fail(f"{args.exe} has no RT_GROUP_ICON to replace")
        target = parse_group_arg(args.group)
        if target is None:
            target = groups[0]
        elif target not in groups:
            fail(f"group {target!r} not found; groups: {groups}")
        group_langs = mod.langs(RT_GROUP_ICON, target)
        old_icons = set()
        for lang in group_langs:
            for icon_id in group_icon_ids(mod.data(RT_GROUP_ICON, target, lang)):
                old_icons.update((icon_id, l) for l in mod.langs(RT_ICON, icon_id))
        kept_ids = set()
        for other in groups:
            if other == target:
                continue
            for lang in mod.langs(RT_GROUP_ICON, other):
                kept_ids.update(group_icon_ids(mod.data(RT_GROUP_ICON, other, lang)))
        old_icons = {(i, l) for (i, l) in old_icons if i not in kept_ids}
        used_ids = set(mod.names(RT_ICON)) - {i for (i, _) in old_icons}
    finally:
        mod.close()

    new_ids, candidate = [], 1
    while len(new_ids) < len(frames):
        if candidate not in used_ids:
            new_ids.append(candidate)
        candidate += 1

    group = bytearray(struct.pack("<HHH", 0, 1, len(frames)))
    for (w, h, colors, res, planes, bpp, blob), icon_id in zip(frames, new_ids):
        group += struct.pack("<BBBBHHIH", w, h, colors, res, planes, bpp, len(blob), icon_id)
    group = bytes(group)

    h = k32.BeginUpdateResourceW(args.exe, False)
    if not h:
        win_err("BeginUpdateResource")
    ok = False
    try:
        target_name = ResName(target)
        for lang in group_langs:
            if not k32.UpdateResourceW(h, LPVOID(RT_GROUP_ICON), target_name.ptr, lang, None, 0):
                win_err(f"delete RT_GROUP_ICON {target!r} lang {lang}")
        for icon_id, lang in sorted(old_icons):
            if not k32.UpdateResourceW(h, LPVOID(RT_ICON), LPVOID(icon_id), lang, None, 0):
                win_err(f"delete RT_ICON {icon_id} lang {lang}")
        buffers = []
        for lang in group_langs:
            for (_, _, _, _, _, _, blob), icon_id in zip(frames, new_ids):
                buf = ctypes.create_string_buffer(blob, len(blob))
                buffers.append(buf)
                if not k32.UpdateResourceW(
                    h, LPVOID(RT_ICON), LPVOID(icon_id), lang, ctypes.cast(buf, LPVOID), len(blob)
                ):
                    win_err(f"write RT_ICON {icon_id}")
            gbuf = ctypes.create_string_buffer(group, len(group))
            buffers.append(gbuf)
            if not k32.UpdateResourceW(
                h, LPVOID(RT_GROUP_ICON), target_name.ptr, lang, ctypes.cast(gbuf, LPVOID), len(group)
            ):
                win_err(f"write RT_GROUP_ICON {target!r}")
        ok = True
    finally:
        if not k32.EndUpdateResourceW(h, not ok):
            win_err("EndUpdateResource")

    mod = Module(args.exe)
    try:
        for lang in group_langs:
            if mod.data(RT_GROUP_ICON, target, lang) != group:
                fail("verification: icon group differs after update")
            for (_, _, _, _, _, _, blob), icon_id in zip(frames, new_ids):
                if mod.data(RT_ICON, icon_id, lang) != blob:
                    fail(f"verification: RT_ICON {icon_id} differs after update")
    finally:
        mod.close()
    print(
        f"patched {args.exe}: group {target!r} langs {group_langs}, "
        f"{len(frames)} frames -> RT_ICON ids {new_ids} (removed {len(old_icons)} old)"
    )


if __name__ == "__main__":
    if sys.platform != "win32":
        fail("Windows only")
    main()
