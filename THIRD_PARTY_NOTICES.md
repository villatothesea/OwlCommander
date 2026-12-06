# Third-party notices

This repository vendors source only to make one reviewed baseline reproducible.
The complete, authoritative license texts remain in each vendored source tree and
in `.cargo/vendor` after bootstrap.

## Source baseline (vendored, not all shipped)

| Component | Source | License | Role |
|---|---|---|---|
| Yazi | `vendor/yazi` | MIT | Frozen engine source (VFS, providers, keymap conventions) |
| GPUI Kit / gpui-component | `vendor/gpui-component` | Apache-2.0 | Legacy v0.1.x GUI; reviewed source only, not part of the v0.2.x runtime |
| Zed audit source | `vendor/zed` | Apache-2.0 | Audit only; never a dependency |
| Cargo dependencies | `.cargo/vendor` | recorded in each vendored crate | Audited from `Cargo.lock` before release |

No source from AGPL-licensed example applications is vendored or copied into
this repository.

## Shipped in OwlCommander v0.2.x

| Component | License | Use |
|---|---|---|
| Native Shell (`nsh`, `nsh-core` 0.8) | Apache-2.0 | TSX UI runtime, native window host, packaging and headless test driver |
| Yazi (engine crates built from `vendor/yazi`) | MIT | VFS / provider model and keymap conventions |
| HelixMono (`app-nsh/assets/fonts/HelixMono-Regular.ttf`) | SIL OFL-1.1 | Monospace tabular typography |
| Solar Icons by 480 Design (`app-nsh/assets/icons`, `app-nsh/src/icons.tsx`) | CC BY 4.0 | UI glyphs; attribution: "Solar Icons" by 480 Design, licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/); adapted (stroke and size normalised) |
| `flate2`, `crc32fast` | MIT OR Apache-2.0 | ZIP / tar.gz packing and browsing, PNG encoding |
| `ignore`, `walkdir`, `regex` | MIT OR Unlicense / MIT OR Apache-2.0 | Name and content search, directory walks |
| RustCrypto `sha2`, `sha1`, `md-5` | MIT OR Apache-2.0 | Checksums and duplicate detection |
| `windows`, `windows-core`, `serde`, `serde_json`, `chrono`, `base64`, `anyhow`, `log` | MIT OR Apache-2.0 | Win32 bindings, bridge protocol, timestamps, data URIs |
| `tailcat` | separate project and license | Optional peer-transfer helper, launched as an external process, not linked or bundled in the source tree |

## Operating-system components (not redistributed)

* Windows Shell COM (`IFileOperation`, Recycle Bin, `SHGetFileInfoW`), the
  Windows Imaging Component (WIC) for image previews, and NTFS `$MFT` / USN
  journal reads for the search index and disk scanner.
* `%SystemRoot%\System32\OpenSSH\{ssh,sftp,scp}.exe` and
  `%SystemRoot%\System32\curl.exe` for SFTP, FTP(S) and WebDAV transports.

## Legacy v0.1.x bundles

v0.1.x portable builds shipped `fd` (sharkdp/fd, MIT OR Apache-2.0) and
`ripgrep` (BurntSushi/ripgrep, MIT OR Unlicense) as `tools/fd.exe` and
`tools/rg.exe`; their license files remain in `tools/`. The v0.2.x bridge
implements search with `ignore`/`walkdir`/`regex` and the NTFS index instead
and does not invoke them.
