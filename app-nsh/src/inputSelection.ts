// Reliable "select the name" for inline rename inputs (files, folders, dock groups).
//
// On the GPUI platform a freshly mounted `Input` takes the focus one frame
// after it is inserted (auto focus waits for the view to be attached), and a
// `setSelection` that lands in the same batch as a value the platform drops
// as stale is skipped. One `setSelection` from the ref callback can therefore
// arrive before the field has its text or its focus. The keeper applies the
// selection again on a few short timers and on focus, and stops for good once
// the user edits, so it never clobbers typing.

/** Delays (ms) after mount / focus at which the selection is applied again. */
export const SELECTION_RETRY_MS: readonly number[] = [0, 30, 80, 160];

/** Window (ms) after mount in which a blur is the platform settling the focus, not the user leaving. */
export const SETTLE_BLUR_MS = 200;

export type SelectionTarget = { setSelection(start: number, end: number): void; focus?(): void };

/**
 * Selects `range()` in the input `target()` now and on each retry until
 * `edited()` turns true. Returns a function that cancels the pending retries.
 */
export function scheduleSelection(
  target: () => SelectionTarget | null,
  range: () => [number, number] | null,
  edited: () => boolean,
): () => void {
  const apply = () => {
    const input = target();
    const r = range();
    if (!input || !r || edited()) return;
    try {
      input.setSelection(r[0], r[1]);
    } catch {}
  };
  let cancelled = false;
  queueMicrotask(() => {
    if (!cancelled) apply();
  });
  const timers = SELECTION_RETRY_MS.map((ms) =>
    setTimeout(() => {
      if (!cancelled) apply();
    }, ms),
  );
  return () => {
    cancelled = true;
    for (const tm of timers) clearTimeout(tm);
  };
}

/**
 * Whether a header click should wait for a possible second click before
 * acting: only headers that rename on double-click wait, so click 1 of a
 * double-click never collapses (and reflows) the block it is renaming.
 */
export const DOUBLE_CLICK_WAIT_MS = 260;
