# DuckCommander repository discipline

## Scope and architecture

* Treat `docs/` as the product contract. Record a decision in
  `docs/decisions/` before changing an architectural boundary or a safety
  semantic.
* Dependencies flow downward only: GPUI/UI → application → bridge → engine →
  platform. GUI code must not perform direct filesystem writes; engine code
  must not reference GPUI types; platform-specific COM/Shell types must not
  escape their adapter.
* All writes follow `Intent → OperationPlan → OperationDispatcher → executor`.
  Never bypass the dispatcher or run the same operation through both Shell and
  Yazi/VFS executors.
* Preserve `Location`/provider capabilities end-to-end. Do not turn every
  location into a local `PathBuf`, and do not represent a non-recoverable
  delete as recycling.

## Dependency and source discipline

* The versions and commits in `UPSTREAM_LOCK.json`, `Cargo.lock`, and
  `.cargo/vendor` are a single frozen baseline. Do not run `cargo update`, use
  floating Git dependencies, or edit vendored upstream source without an
  explicit upgrade/patch decision.
* Use `cargo +1.98.0` and offline, locked builds for normal work. If a direct
  dependency intentionally changes, regenerate the lockfile offline, update
  the recorded lock hash in `UPSTREAM_LOCK.json`, and run the verification
  script before committing.
* Keep `vendor/yazi`, `vendor/gpui-component`, and `vendor/zed` clean. The
  first is the frozen engine source, the second is reviewed component source,
  and Zed is audit-only; the application must never depend on the Zed tree.

## Engineering and verification

* Implement phase-A POCs in small, independently testable units. Do not begin
  phase B until every required POC has a decision record and evidence.
* Keep UI work non-blocking. STA COM/OLE work belongs on the documented broker
  thread; no COM interface pointer crosses thread boundaries.
* Format Rust with `cargo +1.98.0 fmt`; add focused tests for behavior and
  failure paths. Before every commit run:

  ```powershell
  .\scripts\bootstrap.ps1 -VerifyOnly
  cargo +1.98.0 test --locked --offline
  cargo +1.98.0 clippy --locked --offline -- -D warnings
  git diff --check
  ```

* Document any manual Windows validation in the relevant decision record with
  machine/OS context and the exact result. Never claim a manual POC passed
  based on compilation alone.

## Commit rules

* One commit must represent one coherent, buildable change. Do not mix product
  behavior, upstream refreshes, generated artifacts, or unrelated formatting.
* Use imperative Conventional Commit messages, for example
  `feat(poc): add STA COM broker lifecycle probe` or
  `docs: record delete capability decision`.
* Include source, focused tests, decision/docs, and any required lock/hash
  updates in the same commit. Do not commit `target/`, `.cargo/vendor/`, or
  temporary artifacts.
* Before committing, inspect `git status`, `git diff --check`, and the staged
  diff. Do not amend, reset, force-push, or rewrite existing history unless the
  user explicitly requests it.
