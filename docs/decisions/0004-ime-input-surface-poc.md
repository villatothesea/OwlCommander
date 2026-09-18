# 0004: IME input surface POC

Status: wired and build-verified; Windows IME composition manual verification
is pending.

The POC window now renders three independent native GPUI Component
`InputState`/`Input` controls representing the required text-entry surfaces:
an address bar, search, and bulk-rename pattern. They are not custom text
widgets or terminal emulation. The address placeholder deliberately contains
Chinese, Emoji, and right-to-left Arabic text so shaping and fallback are
visible before typing.

Before phase B, test every field with the Windows Chinese IME and record the
OS build, IME, DPI, and results for composing/committing Chinese, Emoji,
mixed LTR/RTL filenames, cursor motion, selection, paste, Escape, and focus
transfer. A successful Rust build does not prove IME composition behavior.
