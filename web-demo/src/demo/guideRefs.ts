import type { ViewRef } from "nsh";
import { owlPos } from "../src/owlCompanionState";

const refs = new Map<string, ViewRef>();

export function registerGuideRef(id: string, ref: unknown) {
  if (!id) return;
  if (ref && typeof (ref as ViewRef).measure === "function") {
    refs.set(id, ref as ViewRef);
  }
}

export interface MeasuredRect {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export async function measureGuideRect(
  candidates: string | string[],
): Promise<MeasuredRect | null> {
  const list = Array.isArray(candidates) ? candidates : [candidates];
  for (const id of list) {
    if (id === "owl-companion-sprite") {
      const p = owlPos();
      if (p) {
        return {
          id,
          x: Math.round(p.x - 23),
          y: Math.round(p.y - 28),
          w: 46,
          h: 29,
        };
      }
    }
    const r = refs.get(id);
    if (!r) continue;
    try {
      const m = await r.measure();
      if (m && m.bounds.size.width >= 2 && m.bounds.size.height >= 2) {
        return {
          id,
          x: Math.round(m.pagePosition.x),
          y: Math.round(m.pagePosition.y),
          w: Math.round(m.bounds.size.width),
          h: Math.round(m.bounds.size.height),
        };
      }
    } catch {
      // unmounted or stale ref — try next candidate
    }
  }
  return null;
}
