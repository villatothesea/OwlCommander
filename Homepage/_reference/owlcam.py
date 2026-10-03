"""Capture OwlCommander surfaces for accurate UI reproduction."""
import ctypes, time, sys, os
from ctypes import wintypes
from PIL import ImageGrab, Image

user32 = ctypes.windll.user32

class RECT(ctypes.Structure):
    _fields_ = [("left", ctypes.c_long), ("top", ctypes.c_long),
                ("right", ctypes.c_long), ("bottom", ctypes.c_long)]

ULONG_PTR = ctypes.c_ulonglong if ctypes.sizeof(ctypes.c_void_p) == 8 else ctypes.c_ulong

class KEYBDINPUT(ctypes.Structure):
    _fields_ = [("wVk", wintypes.WORD), ("wScan", wintypes.WORD),
                ("dwFlags", wintypes.DWORD), ("time", wintypes.DWORD),
                ("dwExtraInfo", ULONG_PTR)]

class MOUSEINPUT(ctypes.Structure):
    _fields_ = [("dx", wintypes.LONG), ("dy", wintypes.LONG),
                ("mouseData", wintypes.DWORD), ("dwFlags", wintypes.DWORD),
                ("time", wintypes.DWORD), ("dwExtraInfo", ULONG_PTR)]

class HARDWAREINPUT(ctypes.Structure):
    _fields_ = [("uMsg", wintypes.DWORD), ("wParamL", wintypes.WORD),
                ("wParamH", wintypes.WORD)]

class _INPUTunion(ctypes.Union):
    _fields_ = [("ki", KEYBDINPUT), ("mi", MOUSEINPUT), ("hi", HARDWAREINPUT)]

class INPUT(ctypes.Structure):
    _fields_ = [("type", wintypes.DWORD), ("u", _INPUTunion)]

INPUT_MOUSE = 0
INPUT_KEYBOARD = 1
KEYEVENTF_KEYUP = 0x0002
KEYEVENTF_UNICODE = 0x0004
MOUSEEVENTF_MOVE = 0x0001
MOUSEEVENTF_LEFTDOWN = 0x0002
MOUSEEVENTF_LEFTUP = 0x0004
MOUSEEVENTF_RIGHTDOWN = 0x0008
MOUSEEVENTF_RIGHTUP = 0x0010
MOUSEEVENTF_WHEEL = 0x0800
MOUSEEVENTF_ABSOLUTE = 0x8000
MOUSEEVENTF_VIRTUALDESK = 0x4000

VK = {
    'ctrl': 0x11, 'shift': 0x10, 'alt': 0x12, 'win': 0x5B,
    'enter': 0x0D, 'esc': 0x1B, 'tab': 0x09, 'space': 0x20,
    'back': 0x08, 'delete': 0x2E, 'up': 0x26, 'down': 0x28,
    'left': 0x25, 'right': 0x27, 'home': 0x24, 'end': 0x23,
    'pageup': 0x21, 'pagedown': 0x22, 'f1': 0x70, 'f2': 0x71,
    'f5': 0x74, 'a': 0x41, 'c': 0x43, 'v': 0x56, 'x': 0x58,
    'z': 0x5A, 'y': 0x59, 'p': 0x50, 'r': 0x52, 'l': 0x4C,
    'n': 0x4E, 's': 0x53, 'h': 0x48, 'k': 0x4B, 'j': 0x4A,
    'g': 0x47, 't': 0x54, 'f': 0x46, 'd': 0x44, 'e': 0x45,
    'tab_x': 0x09, '1': 0x31, '2': 0x32, '3': 0x33, 'plus': 0xBB,
    'oem_comma': 0xBC, 'oem_period': 0xBE, 'oem_minus': 0xBD,
}
SHIFTED = {'+': 0xBB, '?': 0xBF, ':': 0xBA, '~': 0xC0}


def _win():
    hwnd = user32.FindWindowW(None, "OwlCommander")
    if not hwnd:
        # fall back: enumerate
        found = []
        @ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
        def cb(h, l):
            if user32.IsWindowVisible(h) and user32.GetWindowTextLengthW(h) > 0:
                buf = ctypes.create_unicode_buffer(256)
                user32.GetWindowTextW(h, buf, 256)
                if 'OwlCommander' in buf.value or 'DuckCommander' in buf.value:
                    found.append((h, buf.value))
            return True
        user32.EnumWindows(cb, 0)
        if found:
            hwnd = found[0][0]
    return hwnd


def rect(hwnd=None):
    hwnd = hwnd or _win()
    r = RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(r))
    return (r.left, r.top, r.right, r.bottom)


def client_origin(hwnd=None):
    hwnd = hwnd or _win()
    r = RECT()
    user32.GetClientRect(hwnd, ctypes.byref(r))
    pt = wintypes.POINT(0, 0)
    user32.ClientToScreen(hwnd, ctypes.byref(pt))
    return pt.x, pt.y, r.right, r.bottom


def focus():
    hwnd = _win()
    kernel32 = ctypes.windll.kernel32
    fg = user32.GetForegroundWindow()
    fg_thread = user32.GetWindowThreadProcessId(fg, None)
    cur_thread = kernel32.GetCurrentThreadId()
    attached = False
    if fg_thread and cur_thread and fg_thread != cur_thread:
        attached = bool(user32.AttachThreadInput(cur_thread, fg_thread, True))
    try:
        user32.ShowWindow(hwnd, 9)
        user32.BringWindowToTop(hwnd)
        user32.SetForegroundWindow(hwnd)
        user32.SetActiveWindow(hwnd)
        user32.SetFocus(hwnd)
    finally:
        if attached:
            user32.AttachThreadInput(cur_thread, fg_thread, False)
    time.sleep(0.3)
    return hwnd


def _send(*inputs):
    arr = (INPUT * len(inputs))(*inputs)
    user32.SendInput(len(inputs), arr, ctypes.sizeof(INPUT))


def _key(vk, down):
    scan = user32.MapVirtualKeyW(vk, 0)
    inp = INPUT(type=INPUT_KEYBOARD, u=_INPUTunion(ki=KEYBDINPUT(vk, scan, 0 if down else KEYEVENTF_KEYUP, 0, 0)))
    _send(inp)


def key(combo):
    """combo like 'ctrl+shift+p' or 'enter'."""
    parts = [p.strip().lower() for p in combo.split('+') if p.strip()]
    mods = [p for p in parts if p in ('ctrl', 'shift', 'alt', 'win')]
    base = parts[-1]
    for m in mods:
        _key(VK[m], True)
        time.sleep(0.05)
    if len(base) == 1:
        vk = user32.VkKeyScanW(base) & 0xFF
        shift_needed = (user32.VkKeyScanW(base) >> 8) & 1
        if shift_needed and 'shift' not in mods:
            _key(VK['shift'], True)
        _key(vk, True); time.sleep(0.03); _key(vk, False)
        if shift_needed and 'shift' not in mods:
            _key(VK['shift'], False)
    else:
        _key(VK[base], True); time.sleep(0.03); _key(VK[base], False)
    time.sleep(0.05)
    for m in reversed(mods):
        _key(VK[m], False)
        time.sleep(0.04)
    time.sleep(0.15)


def type_text(text):
    for ch in text:
        if ch == '\n':
            key('enter'); continue
        inp = [INPUT(type=INPUT_KEYBOARD, u=_INPUTunion(ki=KEYBDINPUT(0, ord(ch), KEYEVENTF_UNICODE, 0, 0))),
               INPUT(type=INPUT_KEYBOARD, u=_INPUTunion(ki=KEYBDINPUT(0, ord(ch), KEYEVENTF_UNICODE | KEYEVENTF_KEYUP, 0, 0)))]
        _send(*inp)
    time.sleep(0.15)


def move(x, y):
    ox, oy, _, _ = client_origin()
    user32.SetCursorPos(ox + int(x), oy + int(y))
    time.sleep(0.08)


def click(x, y, button='left'):
    move(x, y)
    if button == 'right':
        user32.mouse_event(MOUSEEVENTF_RIGHTDOWN, 0, 0, 0, 0)
        user32.mouse_event(MOUSEEVENTF_RIGHTUP, 0, 0, 0, 0)
    else:
        user32.mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
        user32.mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)
    time.sleep(0.35)


def dblclick(x, y):
    move(x, y)
    for _ in range(2):
        user32.mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
        user32.mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)
        time.sleep(0.05)
    time.sleep(0.5)


def shot(name, outdir):
    hwnd = focus()
    time.sleep(0.35)
    cx0, cy0, cw, ch = client_origin(hwnd)
    img = ImageGrab.grab(bbox=(cx0, cy0, cx0 + cw, cy0 + ch), all_screens=True)
    path = os.path.join(outdir, name + '.png')
    img.save(path)
    print('SHOT', path, img.size)
    return path


def wheel(x, y, amount):
    move(x, y)
    for _ in range(abs(amount)):
        user32.mouse_event(MOUSEEVENTF_WHEEL, 0, 0, 120 if amount > 0 else -120, 0)
        time.sleep(0.02)
    time.sleep(0.3)
