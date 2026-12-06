import type { ViewRef } from "nsh";

type Measured = Awaited<ReturnType<ViewRef["measure"]>>;

/**
 * Measures a view without letting a disposed one throw.
 *
 * On nsh-platform-windows, `ViewRef.measure()` on a view whose component has
 * gone away (a pane from another workspace tab, a closed split) throws
 * synchronously instead of rejecting, which skips any `.catch` and aborts the
 * caller, for example a row drag's `onPanResponderGrant`. This resolves to
 * `null` for a missing, disposed or failing view.
 */
export function measureView(ref: Pick<ViewRef, "measure"> | null | undefined): Promise<Measured | null> {
  if (!ref) return Promise.resolve(null);
  try {
    return ref.measure().catch(() => null);
  } catch {
    return Promise.resolve(null);
  }
}
