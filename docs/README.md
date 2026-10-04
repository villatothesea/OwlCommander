# OwlCommander design documents

This directory defines OwlCommander's final product and implementation contract: a Windows-first, mouse-first native file manager rendered by GPUI. It keeps Yazi's file management, async tasks, VFS, Lua extensions, preview and configuration capabilities without embedding a terminal UI inside a window.

The repository baseline and the single bootstrap entry point live at the repo root: `UPSTREAM_LOCK.json`, `rust-toolchain.toml`, `.cargo/config.toml` and `scripts/bootstrap.ps1`. Until `scripts/bootstrap.ps1 -VerifyOnly` passes, this design cannot enter phase B or any business implementation.

Reading order:

1. [Final architecture & product contract](architecture.md)
2. [Interaction & component spec](ui-interaction-spec.md)
3. [Yazi feature compatibility matrix](yazi-compatibility.md)
4. [Upstream freeze & dependency policy](upstream-lock.md)
5. [Implementation phases, acceptance & risks](delivery-plan.md)
6. [Platform operations, delete & threading model decisions](platform-operation-contract.md)

Together these documents form the single design baseline for all implementation. When the implementation and the documents disagree, update the design decision record first, then write code.
