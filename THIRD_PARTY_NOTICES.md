# Third-party notices

This repository vendors source only to make one reviewed baseline reproducible.
The complete, authoritative license texts remain in each vendored source tree and
in `.cargo/vendor` after bootstrap.

| Component | Source | License |
|---|---|---|
| Yazi | `vendor/yazi` | MIT |
| GPUI Kit / gpui-component | `vendor/gpui-component` | Apache-2.0 |
| Zed audit source | `vendor/zed` | Apache-2.0 |
| Cargo dependencies | `.cargo/vendor` | recorded in each vendored crate; audited from Cargo.lock before release |

No source from AGPL-licensed example applications is vendored or copied into
this repository.

## fd (sharkdp/fd)

Bundled as `tools/fd.exe` (v10.2.0). License: MIT OR Apache-2.0. See `tools/LICENSE-MIT.fd` and `tools/LICENSE-APACHE.fd`.
Source: https://github.com/sharkdp/fd

## ripgrep (BurntSushi/ripgrep)

Bundled as `tools/rg.exe` (v14.1.1). License: MIT OR Unlicense. See `tools/LICENSE-MIT.rg` and `tools/UNLICENSE.rg`.
Source: https://github.com/BurntSushi/ripgrep
