# owl-native

OwlCommander's backend (`app/crates/owl-bridge`) as an in-process NSH native
module, replacing the `owl-bridge.exe` sidecar. See
[decision 0060](../../docs/decisions/0060-v0.2.1-bridge-library-icon-and-window-audit.md).

## JS contract (generated `.nsh/types/owl-native.d.ts`)

```ts
/** Starts the backend; its lines go to `onLine` once `pump()` runs. false if already running / failed. */
export declare function start(onLine: (line: string) => void): boolean;
/** Delivers lines to onLine on the JS thread, in order, until shutdown(); then resolves. */
export declare function pump(): Promise<void>;
/** Queues one request line {"id","method","params"}; false if not running or malformed. */
export declare function send(requestJson: string): boolean;
/** Stops background threads and ends pump(); idempotent. */
export declare function shutdown(): void;
```

Lines are byte-for-byte what `owl-bridge.exe` writes to stdout
(`{"id",...}` responses, `{"event",...}` pushes); malformed JSON yields the
sidecar's `{"id":0,"ok":false,...}` line and `send` returns `false`.

`app-nsh/src/backend.ts` reads `globalThis.__owlNative` as
`{ start(onLine): boolean; send(json): boolean; shutdown?(): void }`. The
packaging script installs this adapter (it also starts `pump()`):

```ts
import * as owlNativeModule from "owl-native";
(globalThis as any).__owlNative = {
  start(onLine: (line: string) => void): boolean {
    const ok = owlNativeModule.start(onLine);
    if (ok) void owlNativeModule.pump();
    return ok;
  },
  send: owlNativeModule.send,
  shutdown: owlNativeModule.shutdown,
};
```

### Why `pump()` exists

`Callback` (the JS function) is `!Send` and only callable on the engine
thread, and a synchronous module function runs outside nsh's task runtime:
calling `nsh_core::spawn` from `start` panics with "no reactive runtime"
(observed under `nsh test`). An `async fn` export runs as a core task, so
`pump()` is where worker/event threads' lines (queued in a `Send` mailbox
whose waker wakes the engine) are handed to `onLine` via `Callback::post`.

## Building

Do **not** build this crate from inside the repository: the root
`.cargo/config.toml` replaces crates.io with `.cargo/vendor`, which holds no
`nsh-*` crates. `scripts/package-windows.ps1` stages `app-nsh/` and this crate
outside the repo and runs `nsh package` there.
