# Frozen plugin inventory

Status: **inventory generation is a phase-A required gate; no plugin is deemed compatible until it has a row in this file.** This initial document deliberately does not list guessed third-party repositories.

## Source scope

* Yazi source baseline: `vendor/yazi` at `a228e69df26b9b9a68de6805099c471af5a86719`.
* Built-in rules are derived from `yazi-config/preset/yazi-default.toml`.
* Official package-manager catalogue is captured by a versioned fetch/manifest script during phase A. Its commit, manifest hash and package entries are appended here before implementation starts.
* User-installed plugins are detected at import time and classified locally; they are never assumed compatible just because they load in terminal Yazi.

## Classification

| Class | Admission rule | GUI behavior |
|---|---|---|
| `functional` | Uses supported filesystem/VFS/task/pubsub/preview contracts and passes Lua contract tests without TUI-only calls | Runs in GUI with declared permissions. |
| `gui-native` | Declares `[gui]` manifest, `api = 1`, and returns valid `GuiView` IR | May render supported GUI surfaces. |
| `tui-fallback` | Calls terminal-only rendering APIs or declares terminal-only surface | Shown as available in “Open in Yazi TUI”; not presented as native GUI support. |
| `unsupported` | Uses unbridged/private/unsafe APIs or fails permissions/contract checks | Disabled with diagnostic and remediation link. |

## Built-in rule families to test

| Rule family from `yazi-default.toml` | Required GUI coverage | Expected class |
|---|---|---|
| fetchers: MIME for folder/local/trash/remote | MIME, capabilities, list decoration | functional |
| spotters/preloaders/previewers: folder/code/json/image/video/PDF/archive/font/trash/error | PreviewPane presenter or explicit fallback | functional / gui-native adapter |
| openers: edit/play/open/reveal/extract/download/trash | Open With and OperationPlan routes | functional |
| open rules: folder/text/image/media/code/archive/VFS/trash/fallback | Deterministic MIME/URL route tests | functional |

## Required generated columns

The phase-A generator must append one row per official package/version:

`name | source commit | package checksum | declared entry points | detected APIs | classification | permissions | automated test | Windows manual test | owner | status`

“No TUI call found” is not alone sufficient for `functional`: the plugin must also pass a real frozen-runtime smoke test with cancellation and error handling.
