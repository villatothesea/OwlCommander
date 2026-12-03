/**
 * 1:1 TypeScript port of OwlCommander's original Owl Companion state machine
 * (`vendor/gpui-component/examples/dock/src/owl_companion.rs` + `main.rs:18745-18960`).
 */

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
