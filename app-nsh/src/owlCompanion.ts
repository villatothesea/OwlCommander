/**
 * 1:1 TypeScript port of OwlCommander's original Owl Companion state machine
 * (`vendor/gpui-component/examples/dock/src/owl_companion.rs` + `main.rs:18745-18960`),
 * extended by Owl Companion 2.0 (ADR 0080): emotions, reactions, particles,
 * plumage colourways and bond. Everything in this module is pure.
 */
import { mixHex } from "./theme";

export const OWL_W = 46;
export const OWL_H = 29;
export const OWL_FOOT = 0.977;
export const VB2PX = OWL_W / 752;

export const PIVOT_FEET: [number, number] = [OWL_W * 0.5, OWL_H * 0.96];
export const PIVOT_HEAD: [number, number] = [(256 + 120) * VB2PX, (330 - 20) * VB2PX];
export const PIVOT_BANK: [number, number] = [OWL_W * 0.5, OWL_H * 0.62];
export const PIVOT_PUPILS: [number, number] = [(256 + 120) * VB2PX, (191.5 - 20) * VB2PX];
export const SHOULDER_L: [number, number] = [(92 + 120) * VB2PX, (300 - 20) * VB2PX];
export const SHOULDER_R: [number, number] = [(420 + 120) * VB2PX, (300 - 20) * VB2PX];

export type OwlPerchId = "home" | "titlebar" | "drives" | "pane";
export type OwlMood = "calm" | "annoyed" | "angry";
export type OwlMode = "hidden" | "home" | "perched" | "flying" | "leaving";

export interface OwlPerchRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OwlPoint {
  x: number;
  y: number;
}

export interface OwlFlight {
  from: OwlPoint;
  c1: OwlPoint;
  c2: OwlPoint;
  to: OwlPoint;
  t0: number;
  durMs: number;
  exit: boolean;
  accel: boolean;
  flapMs: number;
}

export interface OwlBubbleData {
  id: string;
  title: string;
  detail?: string;
  tone: "info" | "ok" | "warn" | "danger";
  say: boolean;
  leftMs: number; // Infinity for sticky
  openedAt: number;
  pausedSince: number | null;
  pausedTotal: number;
  /** A companion quip: ignores the pointer so it never blocks a click (ADR 0080). */
  passive?: boolean;
}

export interface OwlPose {
  lidL: number;
  lidR: number;
  brow: number;
  pupil: [number, number];
  pupilScale: number;
  wingL: number;
  wingR: number;
  wingOpacity: number;
  wingScale: number;
  tilt: number;
  headDy: number;
  headSy: number;
  rot: number;
  ty: number;
  tx: number;
  scale: [number, number];
  eyeAngry: boolean;
  opacity: number;
}

export function defaultOwlPose(): OwlPose {
  return {
    lidL: 0,
    lidR: 0,
    brow: 0,
    pupil: [0, 0],
    pupilScale: 1,
    wingL: 0,
    wingR: 0,
    wingOpacity: 0,
    wingScale: 0.9,
    tilt: 0,
    headDy: 0,
    headSy: 1,
    rot: 0,
    ty: 0,
    tx: 0,
    scale: [1, 1],
    eyeAngry: false,
    opacity: 1,
  };
}

export function owlPoseEqual(a: OwlPose, b: OwlPose): boolean {
  return (
    a.lidL === b.lidL &&
    a.lidR === b.lidR &&
    a.brow === b.brow &&
    a.pupil[0] === b.pupil[0] &&
    a.pupil[1] === b.pupil[1] &&
    a.pupilScale === b.pupilScale &&
    a.wingL === b.wingL &&
    a.wingR === b.wingR &&
    a.wingOpacity === b.wingOpacity &&
    a.wingScale === b.wingScale &&
    a.tilt === b.tilt &&
    a.headDy === b.headDy &&
    a.headSy === b.headSy &&
    a.rot === b.rot &&
    a.ty === b.ty &&
    a.tx === b.tx &&
    a.scale[0] === b.scale[0] &&
    a.scale[1] === b.scale[1] &&
    a.eyeAngry === b.eyeAngry &&
    a.opacity === b.opacity
  );
}

export function isOwlPoseIdle(p: OwlPose): boolean {
  return (
    p.lidL === 0 &&
    p.lidR === 0 &&
    p.brow === 0 &&
    p.pupil[0] === 0 &&
    p.pupil[1] === 0 &&
    p.pupilScale === 1 &&
    p.wingL === 0 &&
    p.wingR === 0 &&
    p.wingOpacity === 0 &&
    p.tilt === 0 &&
    p.headDy === 0 &&
    p.headSy === 1 &&
    p.rot === 0 &&
    p.ty === 0 &&
    p.tx === 0 &&
    p.scale[0] === 1 &&
    p.scale[1] === 1 &&
    !p.eyeAngry
  );
}

export interface Xf {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

export const XF_ID: Xf = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

export function xfAbout(
  pivot: [number, number],
  deg: number,
  sx: number,
  sy: number,
): Xf {
  const rad = (deg * Math.PI) / 180;
  const s = Math.sin(rad);
  const c = Math.cos(rad);
  const a = c * sx;
  const b = s * sx;
  const cc = -s * sy;
  const d = c * sy;
  return {
    a,
    b,
    c: cc,
    d,
    e: pivot[0] - (a * pivot[0] + cc * pivot[1]),
    f: pivot[1] - (b * pivot[0] + d * pivot[1]),
  };
}

export function xfTranslate(dx: number, dy: number): Xf {
  return { a: 1, b: 0, c: 0, d: 1, e: dx, f: dy };
}

export function xfThen(first: Xf, next: Xf): Xf {
  return {
    a: next.a * first.a + next.c * first.b,
    b: next.b * first.a + next.d * first.b,
    c: next.a * first.c + next.c * first.d,
    d: next.b * first.c + next.d * first.d,
    e: next.a * first.e + next.c * first.f + next.e,
    f: next.b * first.e + next.d * first.f + next.f,
  };
}

export function xfApply(x: Xf, p: [number, number]): [number, number] {
  return [x.a * p[0] + x.c * p[1] + x.e, x.b * p[0] + x.d * p[1] + x.f];
}

export interface LayerTransformParts {
  sx: number;
  sy: number;
  rotDeg: number;
  tx: number;
  ty: number;
}

export function xfToParts(
  x: Xf,
  center: [number, number] = [OWL_W / 2, OWL_H / 2],
): LayerTransformParts {
  const sx = Math.max(1e-4, Math.hypot(x.a, x.b));
  const rotRad = Math.atan2(x.b, x.a);
  const sy = (x.a * x.d - x.b * x.c) / sx;
  const moved = xfApply(x, center);
  return {
    sx,
    sy,
    rotDeg: (rotRad * 180) / Math.PI,
    tx: moved[0] - center[0],
    ty: moved[1] - center[1],
  };
}

export interface OwlLayerXf {
  wingL: Xf;
  wingR: Xf;
  head: Xf;
  pupils: Xf;
  lidL: Xf;
  lidR: Xf;
  brow: Xf;
}

export function computeLayerXf(p: OwlPose, bank: number): OwlLayerXf {
  const body = xfThen(
    xfThen(
      xfAbout(PIVOT_FEET, p.rot, p.scale[0], p.scale[1]),
      xfTranslate(p.tx * OWL_W, p.ty * OWL_H),
    ),
    xfAbout(PIVOT_BANK, bank, 1, 1),
  );
  const head = xfThen(
    xfThen(
      xfThen(
        xfAbout(PIVOT_HEAD, 0, 1, p.headSy),
        xfTranslate(0, p.headDy * OWL_H),
      ),
      xfAbout(PIVOT_HEAD, p.tilt, 1, 1),
    ),
    body,
  );
  const slide = (vb: number, closed: number) =>
    xfTranslate(0, -(1 - closed) * vb * VB2PX);
  const wing = (pivot: [number, number], deg: number) =>
    xfThen(xfAbout(pivot, deg, p.wingScale, p.wingScale), body);
  return {
    wingL: wing(SHOULDER_L, p.wingL),
    wingR: wing(SHOULDER_R, -p.wingR),
    head,
    pupils: xfThen(
      xfThen(
        xfTranslate(p.pupil[0] * VB2PX, p.pupil[1] * VB2PX),
        xfAbout(PIVOT_PUPILS, 0, p.pupilScale, p.pupilScale),
      ),
      head,
    ),
    lidL: xfThen(slide(128, p.lidL), head),
    lidR: xfThen(slide(128, p.lidR), head),
    brow: xfThen(slide(92, p.brow), head),
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function fract(v: number): number {
  return v - Math.floor(v);
}

export function cosineEase(t: number): number {
  return -(Math.cos(Math.PI * t) - 1) / 2;
}

export function cubicBezier(
  a: number,
  b: number,
  c: number,
  d: number,
  t: number,
): number {
  const u = 1 - t;
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
}

export function flightDurMs(dist: number): number {
  return clamp(420 + dist * 0.75, 500, 1150);
}

export function buildFlightArc(
  from: OwlPoint,
  to: OwlPoint,
  rand01: number = Math.random(),
): { c1: OwlPoint; c2: OwlPoint; dist: number } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);
  const lift = clamp(dist * 0.28, 24, 120) * (0.8 + 0.4 * rand01);
  const top = Math.min(from.y, to.y);
  return {
    c1: { x: from.x + dx * 0.25, y: Math.max(36, top - lift) },
    c2: { x: from.x + dx * 0.75, y: Math.max(36, top - lift * 0.85) },
    dist,
  };
}

export function moodForStreak(streak: number): OwlMood {
  if (streak >= 12) return "angry";
  if (streak >= 8) return "annoyed";
  return "calm";
}

function kf(t: number, pts: readonly (readonly [number, number])[]): number {
  if (t <= pts[0][0]) return pts[0][1];
  for (let i = 0; i < pts.length - 1; i++) {
    const [t0, v0] = pts[i];
    const [t1, v1] = pts[i + 1];
    if (t <= t1) {
      const f = (t - t0) / Math.max(1e-6, t1 - t0);
      return v0 + (v1 - v0) * f;
    }
  }
  return pts[pts.length - 1][1];
}

export function moveDurMs(m: string): number {
  m = resolveOwlMove(m);
  const extra = OWL_EXTRA_MOVE_DUR[m];
  if (extra !== undefined) return extra;
  switch (m) {
    case "hop":
      return 520;
    case "ruffle":
      return 620;
    case "tilt":
      return 1000;
    case "wink":
      return 650;
    case "wave":
      return 1250;
    case "nod":
      return 800;
    case "look":
      return 1400;
    case "flutter":
      return 1050;
    case "dance":
      return 1300;
    case "bow":
      return 1100;
    case "stretch":
      return 1200;
    case "surprise":
      return 720;
    case "cheer":
      return 950;
    case "point":
      return 1400;
    case "huff":
      return 520;
    case "stomp":
      return 620;
    case "phew":
      return 700;
    case "takeoff":
      return 160;
    case "land":
      return 220;
    case "blink":
      return 150;
    default:
      return 600;
  }
}

export const CLICK_MOVE_POOL = [
  "hop",
  "ruffle",
  "tilt",
  "wink",
  "wave",
  "nod",
  "look",
  "flutter",
  "dance",
  "bow",
  "stretch",
  "surprise",
] as const;

export function pickMove(
  pool: readonly string[],
  last: string,
  randInt: number = Math.floor(Math.random() * 10000),
): string {
  const candidates = pool.filter((m) => m !== last);
  if (candidates.length === 0) return pool[0];
  return candidates[Math.abs(randInt) % candidates.length];
}

export function flapDeg(phase: number): number {
  return 3 + 35 * Math.cos(phase * Math.PI * 2);
}

export function applyMovePose(m: string, t: number, p: OwlPose): void {
  m = resolveOwlMove(m);
  if (applyExtraMovePose(m, t, p)) return;
  switch (m) {
    case "hop":
      p.ty = kf(t, [
        [0, 0],
        [0.22, 0.02],
        [0.52, -0.22],
        [0.82, 0.01],
        [1, 0],
      ]);
      p.scale = [
        kf(t, [
          [0, 1],
          [0.22, 1.07],
          [0.52, 0.95],
          [0.82, 1.05],
          [1, 1],
        ]),
        kf(t, [
          [0, 1],
          [0.22, 0.9],
          [0.52, 1.07],
          [0.82, 0.94],
          [1, 1],
        ]),
      ];
      break;
    case "ruffle":
      p.rot = kf(t, [
        [0, 0],
        [0.2, -6],
        [0.4, 6],
        [0.6, -3],
        [0.8, 2],
        [1, 0],
      ]);
      p.scale = [
        kf(t, [
          [0, 1],
          [0.2, 1.07],
          [0.4, 0.97],
          [0.6, 1.03],
          [0.8, 1],
          [1, 1],
        ]),
        kf(t, [
          [0, 1],
          [0.2, 1.07],
          [0.4, 1.07],
          [0.6, 1.03],
          [0.8, 1],
          [1, 1],
        ]),
      ];
      break;
    case "tilt":
      p.tilt = kf(t, [
        [0, 0],
        [0.25, -13],
        [0.55, -13],
        [0.7, 4],
        [1, 0],
      ]);
      break;
    case "wink":
      p.lidL = kf(t, [
        [0, 0],
        [0.12, 1],
        [0.8, 1],
        [1, 0],
      ]);
      p.tilt = kf(t, [
        [0, 0],
        [0.12, -6],
        [0.8, -6],
        [1, 0],
      ]);
      break;
    case "wave": {
      const beat = fract(t * 4);
      p.wingR = kf(beat, [
        [0, -8],
        [0.5, 46],
        [1, -8],
      ]);
      p.wingOpacity = kf(t, [
        [0, 0],
        [0.08, 1],
        [0.92, 1],
        [1, 0],
      ]);
      break;
    }
    case "nod":
      p.headDy = kf(t, [
        [0, 0],
        [0.2, 0.06],
        [0.4, -0.01],
        [0.6, 0.06],
        [0.8, -0.01],
        [1, 0],
      ]);
      p.tilt = kf(t, [
        [0, 0],
        [0.2, 2],
        [0.6, 2],
        [1, 0],
      ]);
      break;
    case "look":
      p.pupil = [
        kf(t, [
          [0, 0],
          [0.2, -11],
          [0.4, -11],
          [0.6, 10],
          [0.8, 10],
          [1, 0],
        ]),
        kf(t, [
          [0, 0],
          [0.2, 1],
          [0.4, 1],
          [0.6, -2],
          [0.8, -2],
          [1, 0],
        ]),
      ];
      break;
    case "flutter": {
      p.ty = kf(t, [
        [0, 0],
        [0.3, -0.24],
        [0.5, -0.18],
        [0.7, -0.24],
        [1, 0],
      ]);
      const r = flapDeg(fract((t * moveDurMs("flutter")) / 200));
      p.wingL = r;
      p.wingR = r;
      p.wingScale = 1;
      p.wingOpacity = kf(t, [
        [0, 0],
        [0.08, 1],
        [0.92, 1],
        [1, 0],
      ]);
      break;
    }
    case "dance": {
      p.tx = kf(t, [
        [0, 0],
        [0.12, -0.05],
        [0.25, 0],
        [0.37, 0.05],
        [0.5, 0],
        [0.62, -0.05],
        [0.75, 0],
        [0.87, 0.05],
        [1, 0],
      ]);
      p.ty = kf(t, [
        [0, 0],
        [0.12, -0.05],
        [0.25, 0.01],
        [0.37, -0.05],
        [0.5, 0],
        [0.62, -0.05],
        [0.75, 0.01],
        [0.87, -0.05],
        [1, 0],
      ]);
      p.rot = kf(t, [
        [0, 0],
        [0.12, -9],
        [0.25, 0],
        [0.37, 9],
        [0.5, 0],
        [0.62, -9],
        [0.75, 0],
        [0.87, 9],
        [1, 0],
      ]);
      const r = flapDeg(fract((t * moveDurMs("dance")) / 320));
      p.wingL = r;
      p.wingR = r;
      p.wingScale = 1;
      p.wingOpacity = kf(t, [
        [0, 0],
        [0.08, 1],
        [0.92, 1],
        [1, 0],
      ]);
      break;
    }
    case "bow":
      p.headDy = kf(t, [
        [0, 0],
        [0.35, 0.09],
        [0.65, 0.09],
        [1, 0],
      ]);
      p.headSy = kf(t, [
        [0, 1],
        [0.35, 0.9],
        [0.65, 0.9],
        [1, 1],
      ]);
      p.wingL = 34;
      p.wingR = 34;
      p.wingScale = 0.8;
      p.wingOpacity = kf(t, [
        [0, 0],
        [0.1, 1],
        [0.9, 1],
        [1, 0],
      ]);
      break;
    case "stretch":
      p.wingL = kf(t, [
        [0, 0],
        [0.25, -16],
        [0.7, -16],
        [1, 0],
      ]);
      p.wingScale = 0.95;
      p.wingOpacity = kf(t, [
        [0, 0],
        [0.15, 1],
        [0.75, 1],
        [1, 0],
      ]);
      break;
    case "surprise": {
      p.ty = kf(t, [
        [0, 0],
        [0.25, -0.15],
        [0.6, -0.02],
        [1, 0],
      ]);
      const s = kf(t, [
        [0, 1],
        [0.25, 1.05],
        [0.6, 1],
        [1, 1],
      ]);
      p.scale = [s, s];
      p.wingL = -30;
      p.wingR = -30;
      p.wingScale = 0.85;
      p.wingOpacity = kf(t, [
        [0, 0],
        [0.1, 1],
        [0.8, 1],
        [1, 0],
      ]);
      break;
    }
    case "huff":
      p.scale = [
        kf(t, [
          [0, 1],
          [0.3, 1.08],
          [0.6, 0.98],
          [1, 1],
        ]),
        kf(t, [
          [0, 1],
          [0.3, 0.96],
          [0.6, 1.04],
          [1, 1],
        ]),
      ];
      break;
    case "stomp":
      p.ty = kf(t, [
        [0, 0],
        [0.15, -0.1],
        [0.3, 0],
        [0.55, -0.1],
        [0.7, 0],
        [1, 0],
      ]);
      p.tx = kf(t, [
        [0, 0],
        [0.7, 0],
        [0.8, -0.03],
        [0.9, 0.03],
        [1, 0],
      ]);
      p.scale = [
        kf(t, [
          [0, 1],
          [0.28, 1],
          [0.3, 1.06],
          [0.5, 1],
          [0.68, 1],
          [0.7, 1.06],
          [0.8, 1],
          [1, 1],
        ]),
        kf(t, [
          [0, 1],
          [0.28, 1],
          [0.3, 0.92],
          [0.5, 1],
          [0.68, 1],
          [0.7, 0.92],
          [0.8, 1],
          [1, 1],
        ]),
      ];
      break;
    case "phew":
      applyMovePose("ruffle", t * 0.9, p);
      break;
    case "takeoff":
    case "land":
      p.scale = [
        kf(t, [
          [0, 1.08],
          [0.55, 0.96],
          [1, 1],
        ]),
        kf(t, [
          [0, 0.88],
          [0.55, 1.05],
          [1, 1],
        ]),
      ];
      if (m === "land") {
        p.wingOpacity = kf(t, [
          [0, 1],
          [0.7, 0],
        ]);
        p.wingL = kf(t, [
          [0, 20],
          [1, 0],
        ]);
        p.wingR = p.wingL;
      }
      break;
    case "blink": {
      const lid = kf(t, [
        [0, 0],
        [0.5, 1],
        [1, 0],
      ]);
      p.lidL = lid;
      p.lidR = lid;
      break;
    }
    default:
      break;
  }
}

export function bubbleAgeMs(b: OwlBubbleData, now: number): number {
  let paused = b.pausedTotal;
  if (b.pausedSince !== null) {
    paused += Math.max(0, now - b.pausedSince);
  }
  return Math.max(0, now - b.openedAt - paused);
}

export function bubbleExpired(b: OwlBubbleData, now: number): boolean {
  return Number.isFinite(b.leftMs) && bubbleAgeMs(b, now) > b.leftMs;
}

export function bubbleLife(b: OwlBubbleData, now: number): number {
  if (!Number.isFinite(b.leftMs) || b.leftMs <= 0) return 1;
  return clamp(1 - bubbleAgeMs(b, now) / b.leftMs, 0, 1);
}

/** Anchor math matching `main.rs:18869-18908` (`render_owl_bubble`). */
export function computeOwlBubbleLayout(
  fx: number,
  fy: number,
  vw: number,
  vh: number,
  say: boolean,
  hasDetail: boolean,
): {
  below: boolean;
  rightMode: boolean;
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
  tailOffset: number;
} {
  const headTop = fy - OWL_H;
  const estH = say ? 34 : 46 + (hasDetail ? 18 : 0);
  const below = headTop - 8 - estH < 44;
  const rightMode = fx - 40 > vw - 308;
  const rightGap = Math.max(8, vw - (fx + 34));
  const left = Math.max(8, fx - 40);
  const tailOffset = rightMode
    ? clamp(vw - rightGap - fx - 6, 12, 262)
    : clamp(fx - left - 6, 12, 262);

  return {
    below,
    rightMode,
    left: rightMode ? undefined : Math.round(left),
    right: rightMode ? Math.round(rightGap) : undefined,
    top: below ? Math.round(fy + 8) : undefined,
    bottom: below ? undefined : Math.round(Math.max(0, vh - (headTop - 8))),
    tailOffset: Math.round(tailOffset),
  };
}

// ---------------------------------------------------------------------------
// Owl Companion 2.0 (ADR 0080) — choreography, emotions, particles, plumage.
// ---------------------------------------------------------------------------

/** Friendly aliases used by the design brief and the context menu. */
export const OWL_MOVE_ALIASES: Readonly<Record<string, string>> = {
  curious_tilt: "tilt",
  happy_hop: "hop",
};

export function resolveOwlMove(m: string): string {
  return OWL_MOVE_ALIASES[m] ?? m;
}

const OWL_EXTRA_MOVE_DUR: Readonly<Record<string, number>> = {
  wing_wave: 1300,
  happy_dance: 1600,
  celebrate: 1150,
  cozy_purr: 1500,
  sleepy_yawn: 1700,
  doze_bob: 1900,
  curious_peek: 1300,
  dizzy_wobble: 1500,
  double_blink: 460,
  shy_tuck: 1200,
  gasp: 720,
  scowl_stare: 1100,
  proud_puff: 1150,
  breathe: 2200,
  glance: 1100,
};

/** Every move the renderer understands (legacy + 2.0), for menus and tests. */
export const OWL_MOVES: readonly string[] = [
  "hop",
  "ruffle",
  "tilt",
  "wink",
  "wave",
  "nod",
  "look",
  "flutter",
  "dance",
  "bow",
  "stretch",
  "surprise",
  "cheer",
  "point",
  "huff",
  "stomp",
  "phew",
  "takeoff",
  "land",
  "blink",
  ...Object.keys(OWL_EXTRA_MOVE_DUR),
];

/** Tricks offered by the owl's context menu (move id → English label). */
export const OWL_TRICKS: readonly { id: string; label: string; glyph: string }[] = [
  { id: "wing_wave", label: "Wave hello", glyph: "♪" },
  { id: "happy_dance", label: "Happy dance", glyph: "♪" },
  { id: "celebrate", label: "Celebrate", glyph: "✦" },
  { id: "curious_peek", label: "Curious peek", glyph: "?" },
  { id: "stretch", label: "Stretch", glyph: "✦" },
  { id: "shy_tuck", label: "Shy tuck", glyph: "♥" },
  { id: "dizzy_wobble", label: "Dizzy wobble", glyph: "✦" },
];

/** Richer click pool used while emotions are on (legacy pool stays untouched). */
export const OWL_RICH_CLICK_POOL: readonly string[] = [
  ...CLICK_MOVE_POOL,
  "wing_wave",
  "happy_dance",
  "curious_peek",
  "proud_puff",
  "double_blink",
];

/** Glyph a short reaction floats above the head (null: none). */
export function owlMoveGlyph(m: string): string | null {
  switch (resolveOwlMove(m)) {
    case "hop":
    case "dance":
    case "wave":
    case "wing_wave":
    case "happy_dance":
    case "flutter":
      return "♪";
    case "look":
    case "tilt":
    case "curious_peek":
    case "glance":
      return "?";
    case "cozy_purr":
    case "shy_tuck":
    case "bow":
      return "♥";
    case "celebrate":
    case "proud_puff":
    case "stretch":
    case "ruffle":
      return "✦";
    case "surprise":
    case "gasp":
      return "!";
    default:
      return null;
  }
}

const FADE_WINGS: readonly (readonly [number, number])[] = [
  [0, 0],
  [0.08, 1],
  [0.92, 1],
  [1, 0],
];

function applyExtraMovePose(m: string, t: number, p: OwlPose): boolean {
  switch (m) {
    case "wing_wave": {
      const beat = fract(t * 3);
      p.wingR = kf(beat, [
        [0, -6],
        [0.5, 52],
        [1, -6],
      ]);
      p.wingL = kf(t, [
        [0, 0],
        [0.15, 10],
        [0.85, 10],
        [1, 0],
      ]);
      p.wingScale = 0.95;
      p.wingOpacity = kf(t, FADE_WINGS);
      p.tilt = kf(t, [
        [0, 0],
        [0.15, -7],
        [0.85, -7],
        [1, 0],
      ]);
      p.ty = kf(t, [
        [0, 0],
        [0.1, -0.08],
        [0.22, 0],
        [1, 0],
      ]);
      p.lidL = p.lidR = kf(t, [
        [0, 0],
        [0.2, 0.22],
        [0.85, 0.22],
        [1, 0],
      ]);
      return true;
    }
    case "happy_dance": {
      const beat = fract(t * 4);
      const side = Math.floor(t * 4) % 2 === 0 ? -1 : 1;
      p.ty = -0.16 * Math.sin(beat * Math.PI) * (1 - t * 0.3);
      p.tx = side * 0.05 * Math.sin(beat * Math.PI);
      p.rot = side * 10 * Math.sin(beat * Math.PI);
      p.tilt = -side * 6 * Math.sin(beat * Math.PI);
      const r = flapDeg(fract((t * 1600) / 300));
      p.wingL = r;
      p.wingR = r;
      p.wingScale = 1;
      p.wingOpacity = kf(t, FADE_WINGS);
      p.lidL = p.lidR = kf(t, [
        [0, 0],
        [0.1, 0.3],
        [0.9, 0.3],
        [1, 0],
      ]);
      return true;
    }
    case "celebrate": {
      p.ty = kf(t, [
        [0, 0],
        [0.18, 0.02],
        [0.42, -0.3],
        [0.7, 0.01],
        [0.85, -0.06],
        [1, 0],
      ]);
      const s = kf(t, [
        [0, 1],
        [0.18, 0.94],
        [0.42, 1.08],
        [0.7, 0.96],
        [1, 1],
      ]);
      p.scale = [2 - s, s];
      const r = flapDeg(fract((t * 1150) / 220));
      p.wingL = r - 10;
      p.wingR = r - 10;
      p.wingScale = 1;
      p.wingOpacity = kf(t, FADE_WINGS);
      p.lidL = p.lidR = kf(t, [
        [0, 0],
        [0.35, 0.3],
        [0.9, 0.3],
        [1, 0],
      ]);
      return true;
    }
    case "cozy_purr": {
      p.lidL = p.lidR = kf(t, [
        [0, 0],
        [0.15, 0.72],
        [0.85, 0.72],
        [1, 0],
      ]);
      p.tilt = 7 * Math.sin(t * Math.PI * 3) * kf(t, [
        [0, 0],
        [0.15, 1],
        [0.85, 1],
        [1, 0],
      ]);
      const breath = 1 + 0.03 * Math.sin(t * Math.PI * 2);
      p.scale = [breath, 1 + (breath - 1) * 0.6];
      p.headDy = kf(t, [
        [0, 0],
        [0.2, 0.025],
        [0.8, 0.025],
        [1, 0],
      ]);
      return true;
    }
    case "sleepy_yawn": {
      p.headSy = kf(t, [
        [0, 1],
        [0.35, 1.07],
        [0.6, 1.07],
        [1, 1],
      ]);
      p.tilt = kf(t, [
        [0, 0],
        [0.35, -9],
        [0.6, -9],
        [1, 3],
      ]);
      p.lidL = p.lidR = kf(t, [
        [0, 0.4],
        [0.35, 0.92],
        [0.65, 0.92],
        [1, 0.7],
      ]);
      p.wingL = p.wingR = kf(t, [
        [0, 0],
        [0.4, -18],
        [0.6, -18],
        [1, 0],
      ]);
      p.wingScale = 0.92;
      p.wingOpacity = kf(t, [
        [0, 0],
        [0.25, 1],
        [0.7, 1],
        [0.9, 0],
      ]);
      return true;
    }
    case "doze_bob": {
      p.headDy = kf(t, [
        [0, 0.03],
        [0.55, 0.075],
        [0.62, 0.012],
        [1, 0.03],
      ]);
      p.tilt = kf(t, [
        [0, 5],
        [0.55, 9],
        [0.62, 3],
        [1, 5],
      ]);
      p.lidL = p.lidR = 0.9;
      return true;
    }
    case "curious_peek": {
      p.tilt = kf(t, [
        [0, 0],
        [0.2, -15],
        [0.45, -15],
        [0.6, 11],
        [0.85, 11],
        [1, 0],
      ]);
      p.tx = kf(t, [
        [0, 0],
        [0.2, -0.04],
        [0.45, -0.04],
        [0.6, 0.04],
        [0.85, 0.04],
        [1, 0],
      ]);
      p.pupil = [
        kf(t, [
          [0, 0],
          [0.2, -9],
          [0.45, -9],
          [0.6, 9],
          [0.85, 9],
          [1, 0],
        ]),
        -2 * Math.sin(t * Math.PI),
      ];
      p.pupilScale = kf(t, [
        [0, 1],
        [0.2, 1.14],
        [0.85, 1.14],
        [1, 1],
      ]);
      return true;
    }
    case "dizzy_wobble": {
      const env = 1 - t;
      p.rot = 11 * Math.sin(t * Math.PI * 6) * env;
      p.tilt = -8 * Math.sin(t * Math.PI * 6 + 0.8) * env;
      const a = t * Math.PI * 6;
      p.pupil = [8 * Math.cos(a) * env, 6 * Math.sin(a) * env];
      p.lidL = 0.25 * env;
      p.lidR = 0.45 * env;
      return true;
    }
    case "double_blink": {
      const lid = kf(t, [
        [0, 0],
        [0.2, 1],
        [0.4, 0],
        [0.6, 1],
        [0.8, 0],
        [1, 0],
      ]);
      p.lidL = lid;
      p.lidR = lid;
      return true;
    }
    case "shy_tuck": {
      p.headDy = kf(t, [
        [0, 0],
        [0.25, 0.055],
        [0.75, 0.055],
        [1, 0],
      ]);
      p.headSy = kf(t, [
        [0, 1],
        [0.25, 0.93],
        [0.75, 0.93],
        [1, 1],
      ]);
      p.tilt = kf(t, [
        [0, 0],
        [0.25, 8],
        [0.75, 8],
        [1, 0],
      ]);
      p.lidL = p.lidR = kf(t, [
        [0, 0],
        [0.25, 0.45],
        [0.75, 0.45],
        [1, 0],
      ]);
      p.wingL = p.wingR = 30;
      p.wingScale = 0.82;
      p.wingOpacity = kf(t, [
        [0, 0],
        [0.15, 1],
        [0.85, 1],
        [1, 0],
      ]);
      return true;
    }
    case "gasp": {
      p.ty = kf(t, [
        [0, 0],
        [0.18, -0.13],
        [0.5, -0.02],
        [1, 0],
      ]);
      p.scale = [
        kf(t, [
          [0, 1],
          [0.18, 0.95],
          [0.5, 1],
          [1, 1],
        ]),
        kf(t, [
          [0, 1],
          [0.18, 1.07],
          [0.5, 1],
          [1, 1],
        ]),
      ];
      p.pupilScale = kf(t, [
        [0, 1],
        [0.15, 0.62],
        [0.75, 0.7],
        [1, 1],
      ]);
      p.wingL = p.wingR = -32;
      p.wingScale = 0.86;
      p.wingOpacity = kf(t, [
        [0, 0],
        [0.1, 1],
        [0.75, 1],
        [1, 0],
      ]);
      return true;
    }
    case "scowl_stare": {
      p.brow = kf(t, [
        [0, 0],
        [0.15, 0.8],
        [0.85, 0.8],
        [1, 0],
      ]);
      p.lidL = p.lidR = kf(t, [
        [0, 0],
        [0.15, 0.35],
        [0.85, 0.35],
        [1, 0],
      ]);
      p.pupilScale = kf(t, [
        [0, 1],
        [0.15, 0.82],
        [0.85, 0.82],
        [1, 1],
      ]);
      p.headDy = kf(t, [
        [0, 0],
        [0.15, 0.015],
        [0.85, 0.015],
        [1, 0],
      ]);
      return true;
    }
    case "proud_puff": {
      const s = kf(t, [
        [0, 1],
        [0.3, 1.08],
        [0.75, 1.08],
        [1, 1],
      ]);
      p.scale = [s, 1 + (s - 1) * 0.7];
      p.headDy = kf(t, [
        [0, 0],
        [0.3, -0.045],
        [0.75, -0.045],
        [1, 0],
      ]);
      p.tilt = kf(t, [
        [0, 0],
        [0.3, -4],
        [0.75, -4],
        [1, 0],
      ]);
      p.lidL = p.lidR = kf(t, [
        [0, 0],
        [0.3, 0.3],
        [0.75, 0.3],
        [1, 0],
      ]);
      p.wingL = p.wingR = kf(t, [
        [0, 0],
        [0.3, -12],
        [0.75, -12],
        [1, 0],
      ]);
      p.wingScale = 0.9;
      p.wingOpacity = kf(t, [
        [0, 0],
        [0.25, 0.9],
        [0.8, 0.9],
        [1, 0],
      ]);
      return true;
    }
    case "breathe": {
      const b = Math.sin(t * Math.PI);
      p.scale = [1 + 0.018 * b, 1 + 0.03 * b];
      p.headDy = -0.012 * b;
      return true;
    }
    case "glance":
      p.pupil = [
        kf(t, [
          [0, 0],
          [0.18, 9],
          [0.55, 9],
          [0.7, 0],
          [1, 0],
        ]),
        kf(t, [
          [0, 0],
          [0.18, -2],
          [0.55, -2],
          [0.7, 0],
          [1, 0],
        ]),
      ];
      return true;
    default:
      return false;
  }
}

// --- Emotions --------------------------------------------------------------

export type OwlEmotion =
  | "calm"
  | "curious"
  | "happy"
  | "proud"
  | "cozy"
  | "sleepy"
  | "startled"
  | "annoyed"
  | "angry";

export const OWL_EMOTIONS: readonly OwlEmotion[] = [
  "calm",
  "curious",
  "happy",
  "proud",
  "cozy",
  "sleepy",
  "startled",
  "annoyed",
  "angry",
];

/** English label of an emotion (a `lang.ts` key). */
export const OWL_EMOTION_LABEL: Readonly<Record<OwlEmotion, string>> = {
  calm: "Calm",
  curious: "Curious",
  happy: "Happy",
  proud: "Proud",
  cozy: "Cozy",
  sleepy: "Sleepy",
  startled: "Startled",
  annoyed: "Annoyed",
  angry: "Angry",
};

/** Companionship state: warmth (affection) and energy, both in 0..1. */
export interface OwlHeart {
  warmth: number;
  energy: number;
}

export const OWL_HEART_REST: OwlHeart = { warmth: 0.4, energy: 0.6 };
/** Warmth at which a resting owl settles into `cozy`. */
export const OWL_COZY_WARMTH = 0.75;
/** No pointer or file activity for this long → the owl dozes off. */
export const OWL_DOZE_AFTER_MS = 180_000;
/** Half-life of warmth/energy drifting back to rest. */
export const OWL_HEART_HALF_LIFE_MS = 120_000;

export function nudgeOwlHeart(h: OwlHeart, dWarmth: number, dEnergy = 0): OwlHeart {
  return {
    warmth: clamp(h.warmth + dWarmth, 0, 1),
    energy: clamp(h.energy + dEnergy, 0, 1),
  };
}

/** Exponential drift of warmth/energy back toward {@link OWL_HEART_REST}. */
export function decayOwlHeart(h: OwlHeart, dtMs: number): OwlHeart {
  if (!(dtMs > 0)) return h;
  const k = Math.pow(0.5, dtMs / OWL_HEART_HALF_LIFE_MS);
  return {
    warmth: OWL_HEART_REST.warmth + (h.warmth - OWL_HEART_REST.warmth) * k,
    energy: OWL_HEART_REST.energy + (h.energy - OWL_HEART_REST.energy) * k,
  };
}

/** The emotion the owl settles into when nothing in particular happens. */
export function owlRestingEmotion(input: {
  streakMood: OwlMood;
  heart: OwlHeart;
  idleMs: number;
  napping: boolean;
}): OwlEmotion {
  if (input.streakMood === "angry") return "angry";
  if (input.streakMood === "annoyed") return "annoyed";
  if (input.napping || input.idleMs >= OWL_DOZE_AFTER_MS) return "sleepy";
  if (input.heart.warmth >= OWL_COZY_WARMTH) return "cozy";
  return "calm";
}

/** Short-lived emotion (a reaction) layered over the resting one. */
export interface OwlEmotionFlash {
  emotion: OwlEmotion;
  until: number;
}

export function owlEffectiveEmotion(
  resting: OwlEmotion,
  flash: OwlEmotionFlash | null,
  now: number,
): OwlEmotion {
  // Poke-annoyance always wins; a flash only colours a non-grumpy owl.
  if (resting === "annoyed" || resting === "angry") return resting;
  if (flash && now < flash.until) return flash.emotion;
  return resting;
}

/** Static facial/body expression of an emotion (no time dependence → zero frames at rest). */
export function applyOwlEmotionExpression(e: OwlEmotion, p: OwlPose): void {
  switch (e) {
    case "curious":
      p.tilt = -8;
      p.pupilScale = 1.12;
      break;
    case "happy":
      p.lidL = p.lidR = 0.26;
      p.headDy = -0.015;
      break;
    case "proud":
      p.lidL = p.lidR = 0.2;
      p.headDy = -0.035;
      p.headSy = 1.03;
      break;
    case "cozy":
      p.lidL = p.lidR = 0.55;
      p.tilt = 5;
      p.pupilScale = 0.95;
      break;
    case "sleepy":
      p.lidL = p.lidR = 0.8;
      p.headDy = 0.035;
      p.tilt = 6;
      break;
    case "startled":
      p.pupilScale = 0.72;
      p.scale = [0.98, 1.04];
      break;
    case "annoyed":
      p.brow = 0.55;
      break;
    case "angry":
      p.brow = 1;
      p.eyeAngry = true;
      p.pupilScale = 0.8;
      break;
    default:
      break;
  }
}

export function lerpOwlPose(a: OwlPose, b: OwlPose, t: number): OwlPose {
  const k = clamp(t, 0, 1);
  const l = (x: number, y: number) => x + (y - x) * k;
  return {
    lidL: l(a.lidL, b.lidL),
    lidR: l(a.lidR, b.lidR),
    brow: l(a.brow, b.brow),
    pupil: [l(a.pupil[0], b.pupil[0]), l(a.pupil[1], b.pupil[1])],
    pupilScale: l(a.pupilScale, b.pupilScale),
    wingL: l(a.wingL, b.wingL),
    wingR: l(a.wingR, b.wingR),
    wingOpacity: l(a.wingOpacity, b.wingOpacity),
    wingScale: l(a.wingScale, b.wingScale),
    tilt: l(a.tilt, b.tilt),
    headDy: l(a.headDy, b.headDy),
    headSy: l(a.headSy, b.headSy),
    rot: l(a.rot, b.rot),
    ty: l(a.ty, b.ty),
    tx: l(a.tx, b.tx),
    scale: [l(a.scale[0], b.scale[0]), l(a.scale[1], b.scale[1])],
    eyeAngry: k < 0.5 ? a.eyeAngry : b.eyeAngry,
    opacity: l(a.opacity, b.opacity),
  };
}

/** Pose of an emotion's expression alone. */
export function owlExpressionPose(e: OwlEmotion): OwlPose {
  const p = defaultOwlPose();
  applyOwlEmotionExpression(e, p);
  return p;
}

/** Expressions ease into each other over this long. */
export const OWL_EXPRESSION_BLEND_MS = 280;

// --- Reactions to real desktop activity -------------------------------------

export type OwlNoticeKind = "triumph" | "success" | "alert" | "error" | "info";

const OWL_TRIUMPH_RE =
  /\b(copied \d|copied \w+ item|moved \d|moved \w+ item|packed|extracted|verified|checksum|connected|paired|synchroni[sz]ed|safe to remove|ejected|scan (complete|finished)|disk scan|restored|uploaded|downloaded|bulk renamed|split into|combined|transfer(red)? complete)/i;

/** Classifies a notification (English or already-localized title) by tone and wording. */
export function classifyOwlNotice(
  title: string,
  tone: "info" | "ok" | "warn" | "danger",
): OwlNoticeKind {
  if (tone === "danger") return "error";
  if (tone === "warn") return "alert";
  if (tone === "ok") return OWL_TRIUMPH_RE.test(title) ? "triumph" : "success";
  return "info";
}

export type OwlQuipKind = "triumph" | "error" | "pet" | "nap" | "wake" | "bond" | "greet";

export interface OwlReaction {
  emotion: OwlEmotion;
  move: string | null;
  glyph: string | null;
  glyphs: number;
  holdMs: number;
  warmth: number;
  energy: number;
  quip: OwlQuipKind | null;
}

export function owlReactionFor(kind: OwlNoticeKind): OwlReaction {
  switch (kind) {
    case "triumph":
      return { emotion: "proud", move: "celebrate", glyph: "✦", glyphs: 3, holdMs: 4200, warmth: 0.05, energy: 0.12, quip: "triumph" };
    case "success":
      return { emotion: "happy", move: "nod", glyph: "♪", glyphs: 1, holdMs: 2600, warmth: 0.02, energy: 0.05, quip: null };
    case "error":
      return { emotion: "startled", move: "gasp", glyph: "!", glyphs: 1, holdMs: 2800, warmth: 0, energy: 0.1, quip: "error" };
    case "alert":
      return { emotion: "curious", move: "curious_peek", glyph: "?", glyphs: 1, holdMs: 2200, warmth: 0, energy: 0.05, quip: null };
    default:
      return { emotion: "curious", move: "glance", glyph: null, glyphs: 0, holdMs: 1400, warmth: 0, energy: 0.02, quip: null };
  }
}

/** English quip lines (all are `lang.ts` keys). */
export const OWL_QUIPS: Readonly<Record<OwlQuipKind, readonly string[]>> = {
  triumph: ["Nailed it!", "Neatly done.", "Hoo-ray!", "All tucked in."],
  error: ["Hoo… that didn't work.", "Oh no — let's take a look.", "Careful, something went wrong."],
  pet: ["Hoo… that's nice.", "Mmm, cozy.", "You're my favourite human."],
  nap: ["Wake me if you need me.", "Just resting my eyes…"],
  wake: ["Hoo? I'm up, I'm up!", "That was a lovely nap."],
  bond: ["We make a good team.", "I'm glad I perch here."],
  greet: ["Hoo! I'll keep you posted."],
};

export function pickOwlQuip(kind: OwlQuipKind, seq: number): string {
  const lines = OWL_QUIPS[kind];
  return lines[Math.abs(Math.floor(seq)) % lines.length];
}

// --- Bond -------------------------------------------------------------------

export const OWL_BOND_THRESHOLDS: readonly number[] = [0, 5, 20, 50, 120, 300];
export const OWL_BOND_TITLES: readonly string[] = [
  "New friend",
  "Acquaintance",
  "Buddy",
  "Close friend",
  "Best friend",
  "Soulmate",
];

export function owlBondLevel(points: number): number {
  const v = Number.isFinite(points) ? Math.max(0, points) : 0;
  let lvl = 0;
  for (let i = 0; i < OWL_BOND_THRESHOLDS.length; i++) {
    if (v >= OWL_BOND_THRESHOLDS[i]) lvl = i;
  }
  return lvl;
}

/** Progress (0..1) from the current bond level to the next; 1 at the top. */
export function owlBondProgress(points: number): number {
  const lvl = owlBondLevel(points);
  if (lvl >= OWL_BOND_THRESHOLDS.length - 1) return 1;
  const lo = OWL_BOND_THRESHOLDS[lvl];
  const hi = OWL_BOND_THRESHOLDS[lvl + 1];
  return clamp((Math.max(0, points) - lo) / (hi - lo), 0, 1);
}

// --- Floating micro-FX ------------------------------------------------------

export interface OwlParticle {
  id: number;
  glyph: string;
  t0: number;
  durMs: number;
  /** Horizontal start offset from the head centre, px. */
  dx: number;
  /** Horizontal drift over the particle's life, px. */
  drift: number;
}

export const OWL_PARTICLE_MAX = 5;
export const OWL_PARTICLE_RISE = 18;

export function makeOwlParticles(
  glyph: string,
  count: number,
  now: number,
  firstId: number,
): OwlParticle[] {
  const n = clamp(Math.floor(count), 0, OWL_PARTICLE_MAX);
  const out: OwlParticle[] = [];
  for (let i = 0; i < n; i++) {
    const spread = n === 1 ? 0 : (i / (n - 1)) * 2 - 1;
    out.push({
      id: firstId + i,
      glyph,
      t0: now + i * 140,
      durMs: glyph === "z" ? 1800 : 1100,
      dx: glyph === "z" ? 9 : spread * 12 + 4,
      drift: glyph === "z" ? 8 : spread * 6 + (i % 2 === 0 ? 3 : -3),
    });
  }
  return out;
}

/** Frame of a particle: offsets from the owl's head-top centre, opacity and scale. */
export function owlParticleFrame(
  p: OwlParticle,
  now: number,
): { x: number; y: number; opacity: number; scale: number; done: boolean } {
  const t = (now - p.t0) / p.durMs;
  if (t >= 1) return { x: p.dx + p.drift, y: -OWL_PARTICLE_RISE, opacity: 0, scale: 1, done: true };
  const k = clamp(t, 0, 1);
  const rise = 1 - (1 - k) * (1 - k);
  return {
    x: p.dx + p.drift * k + (p.glyph === "z" ? Math.sin(k * Math.PI * 2) * 2 : 0),
    y: -OWL_PARTICLE_RISE * rise,
    opacity: t < 0 ? 0 : kf(k, [
      [0, 0],
      [0.15, 1],
      [0.6, 1],
      [1, 0],
    ]),
    scale: kf(k, [
      [0, 0.6],
      [0.2, 1],
      [1, 1.05],
    ]),
    done: false,
  };
}

// --- Plumage ----------------------------------------------------------------

export type OwlPlumageId =
  | "theme"
  | "aurora"
  | "sakura"
  | "cobalt"
  | "emerald"
  | "amber"
  | "rainbow";

export interface OwlPalette {
  body: string;
  wing: string;
  eye: string;
  eyeAngry: string;
  pupil: string;
  beak: string;
  /** Particle / accent colour. */
  glow: string;
}

/** The theme tokens a palette needs (a structural subset of `OwlTokens`). */
export interface OwlPaletteTokens {
  dark: boolean;
  text: string;
  surface: string;
  raised: string;
  bg: string;
  folder: string;
  danger: string;
  accent: string;
}

interface OwlColorway {
  id: OwlPlumageId;
  name: string;
  body: string;
  wing: string;
  eye: string;
  pupil: string;
  beak: string;
  glow: string;
  /** How far the body lifts toward white on dark themes (contrast). */
  liftDark: number;
}

const COLORWAYS: readonly OwlColorway[] = [
  { id: "aurora", name: "Aurora", body: "#1d9a96", wing: "#7b5cd6", eye: "#c9fbff", pupil: "#1b1446", beak: "#f2c14e", glow: "#5fe0e6", liftDark: 0.08 },
  { id: "sakura", name: "Sakura", body: "#e58aa8", wing: "#f8e6d2", eye: "#fbe3d4", pupil: "#5a2333", beak: "#d6957a", glow: "#f29bb8", liftDark: 0 },
  { id: "cobalt", name: "Midnight Cobalt", body: "#1f3f8f", wing: "#4fb3ff", eye: "#ffbf3c", pupil: "#0b1530", beak: "#ffcf70", glow: "#4fb3ff", liftDark: 0.22 },
  { id: "emerald", name: "Matcha Emerald", body: "#2f8f5b", wing: "#a3e4c2", eye: "#f4f1d0", pupil: "#12301f", beak: "#e8a93a", glow: "#7fd6a6", liftDark: 0.1 },
  { id: "amber", name: "Golden Barn", body: "#c2832e", wing: "#f3e3c3", eye: "#fff6e0", pupil: "#3a2208", beak: "#e0572b", glow: "#f0b44c", liftDark: 0 },
];

/** Plumage choices in display order with three preview swatches each. */
export const OWL_PLUMAGES: readonly { id: OwlPlumageId; name: string; swatch: readonly [string, string, string] }[] = [
  { id: "theme", name: "Theme Ink", swatch: ["#2b2b2b", "#8a8a8a", "#f0b45a"] },
  ...COLORWAYS.map((c) => ({ id: c.id, name: c.name, swatch: [c.body, c.wing, c.eye] as const })),
  { id: "rainbow", name: "Spectrum Shift", swatch: ["#e0508a", "#4fb3ff", "#7fd67a"] },
];

export function isOwlPlumage(v: unknown): v is OwlPlumageId {
  return typeof v === "string" && OWL_PLUMAGES.some((p) => p.id === v);
}

function hexToRgb(hex: string): [number, number, number] {
  let h = hex.trim().replace(/^#/, "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const n = Number.parseInt(h.slice(0, 6), 16);
  if (!Number.isFinite(n)) return [0, 0, 0];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const c = (v: number) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

export function hslToHex(h: number, s: number, l: number): string {
  const hh = (((h % 360) + 360) % 360) / 360;
  const f = (n: number) => {
    const k = (n + hh * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return rgbToHex(f(0) * 255, f(8) * 255, f(4) * 255);
}

function hexToHsl(hex: string): [number, number, number] {
  const [r0, g0, b0] = hexToRgb(hex);
  const r = r0 / 255;
  const g = g0 / 255;
  const b = b0 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

/** Rotates a colour's hue by `deg`, keeping saturation and lightness. */
export function rotateHue(hex: string, deg: number): string {
  if (!deg) return rgbToHex(...hexToRgb(hex));
  const [h, s, l] = hexToHsl(hex);
  return hslToHex(h + deg, s, l);
}

/**
 * Hue shift applied to a plumage: Spectrum Shift sits at `hueDeg` on the
 * wheel (the clock only advances it while shimmer is on); other colourways
 * shimmer ±12° when `shimmer` is on; Theme Ink never shifts.
 */
export function owlPlumageHueShift(
  plumage: OwlPlumageId,
  shimmer: boolean,
  hueDeg: number,
): number {
  if (plumage === "theme") return 0;
  if (plumage === "rainbow") return hueDeg;
  return shimmer ? 12 * Math.sin((hueDeg * Math.PI) / 180) : 0;
}

/** Palette of a plumage over the current theme, optionally hue-shifted. */
export function owlPalette(
  plumage: OwlPlumageId,
  t: OwlPaletteTokens,
  hueShiftDeg = 0,
): OwlPalette {
  if (plumage === "theme") {
    const light = !t.dark;
    const eye = light ? t.raised : mixHex(t.folder, "#ffffff", 0.35);
    return {
      body: t.text,
      wing: mixHex(t.text, t.surface, light ? 0.14 : 0.18),
      eye,
      eyeAngry: mixHex(eye, t.danger, 0.45),
      pupil: light ? t.text : t.bg,
      beak: mixHex(t.folder, "#ff8a3d", 0.45),
      glow: t.accent,
    };
  }
  let c: Omit<OwlColorway, "id" | "name">;
  if (plumage === "rainbow") {
    const h = 330 + hueShiftDeg;
    c = {
      body: hslToHex(h, 0.62, 0.55),
      wing: hslToHex(h + 150, 0.7, 0.68),
      eye: hslToHex(h + 60, 0.85, 0.9),
      pupil: hslToHex(h + 240, 0.55, 0.16),
      beak: hslToHex(h + 40, 0.85, 0.6),
      glow: hslToHex(h + 100, 0.8, 0.62),
      liftDark: 0,
    };
    hueShiftDeg = 0;
  } else {
    c = COLORWAYS.find((w) => w.id === plumage) ?? COLORWAYS[0];
  }
  const sh = (hex: string) => rotateHue(hex, hueShiftDeg);
  const body = t.dark && c.liftDark > 0 ? mixHex(sh(c.body), "#ffffff", c.liftDark) : sh(c.body);
  const eye = sh(c.eye);
  return {
    body,
    wing: sh(c.wing),
    eye,
    eyeAngry: mixHex(eye, t.danger, 0.55),
    pupil: sh(c.pupil),
    beak: sh(c.beak),
    glow: sh(c.glow),
  };
}

/** Degrees of Spectrum Shift hue per millisecond of animation (a full turn in 12 s). */
export const OWL_HUE_DEG_PER_MS = 0.03;
