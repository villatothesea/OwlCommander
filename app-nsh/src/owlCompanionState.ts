import { batch, reduceMotion, signal } from "nsh";
import { t } from "./lang";
import {
  applyMovePose,
  bubbleExpired,
  bubbleLife,
  buildFlightArc,
  CLICK_MOVE_POOL,
  cosineEase,
  cubicBezier,
  defaultOwlPose,
  flapDeg,
  flightDurMs,
  moodForStreak,
  moveDurMs,
  OWL_H,
  OWL_HEART_REST,
  OWL_EXPRESSION_BLEND_MS,
  OWL_HUE_DEG_PER_MS,
  OWL_PARTICLE_MAX,
  OWL_RICH_CLICK_POOL,
  classifyOwlNotice,
  decayOwlHeart,
  isOwlPlumage,
  lerpOwlPose,
  makeOwlParticles,
  nudgeOwlHeart,
  owlBondLevel,
  owlEffectiveEmotion,
  owlExpressionPose,
  owlMoveGlyph,
  owlPalette,
  owlParticleFrame,
  owlPlumageHueShift,
  owlPoseEqual,
  owlReactionFor,
  owlRestingEmotion,
  pickMove,
  pickOwlQuip,
  type OwlEmotion,
  type OwlEmotionFlash,
  type OwlHeart,
  type OwlNoticeKind,
  type OwlPalette,
  type OwlPaletteTokens,
  type OwlParticle,
  type OwlPlumageId,
  type OwlQuipKind,
  type OwlBubbleData,
  type OwlFlight,
  type OwlMode,
  type OwlMood,
  type OwlPerchId,
  type OwlPerchRect,
  type OwlPoint,
  type OwlPose,
} from "./owlCompanion";
export type {
  OwlEmotion,
  OwlHeart,
  OwlParticle,
  OwlPlumageId,
  OwlBubbleData,
  OwlFlight,
  OwlMode,
  OwlMood,
  OwlPerchId,
  OwlPerchRect,
  OwlPoint,
  OwlPose,
} from "./owlCompanion";
import {
  backendLive,
  owlBank,
  owlBond,
  owlBubbleCountdown,
  owlBubbleNotifications,
  owlColorful,
  owlFlyToTarget,
  owlHooks,
  owlHuffed,
  owlMode,
  owlMood,
  owlMoodEnabled,
  owlPerch,
  owlPerchRects,
  owlPlumage,
  owlQuips,
  owlRainbowMode,
  owlStreak,
  schedulePersistSettings,
  settingsOpen,
  showOwlCompanion,
  windowViewport,
} from "./state";

// 1:1 Owl Companion state machine (exact parity with owl_companion.rs & main.rs:18745-18960)
export const owlFlight = signal<OwlFlight | null>(null);
export const owlBubble = signal<OwlBubbleData | null>(null);
export const owlBubbleLife = signal<number>(1);
export const owlPos = signal<OwlPoint | null>({ x: 1316, y: 899 });
export const owlPose = signal<OwlPose>(defaultOwlPose());
// Owl Companion 2.0 live state (session-local, never persisted)
export const owlEmotion = signal<OwlEmotion>("calm");
export const owlHeart = signal<OwlHeart>({ ...OWL_HEART_REST });
export const owlNapping = signal<boolean>(false);
export const owlParticles = signal<OwlParticle[]>([]);
/** Frame clock for particles; only advances while particles are alive. */
export const owlFxClock = signal<number>(0);
/** Spectrum Shift hue (degrees); only advances while the owl animates. */
export const owlHue = signal<number>(0);

let owlFlash: OwlEmotionFlash | null = null;
let owlExprFrom: OwlPose | null = null;
let owlExprT0 = 0;
let owlLastActivityAt = Date.now();
let owlHoverSince: number | null = null;
let owlLastPetAt = Number.NEGATIVE_INFINITY;
let owlLastQuipAt = Number.NEGATIVE_INFINITY;
let owlQuipSeq = 0;
let owlLastReactAt = Number.NEGATIVE_INFINITY;
let owlLastBondAt = Number.NEGATIVE_INFINITY;
let owlLastHeartAt = Date.now();
let owlNextIdleLifeAt = Date.now() + 9000;
let owlSleepSince: number | null = null;
let owlParticleSeq = 1;
let owlLastHueStepAt: number | null = null;
let owlIdleLoopWanted = false;
/** A dozing owl stops its idle life after this long, so a parked app goes fully still. */
const OWL_DEEP_SLEEP_MS = 8 * 60_000;

let owlLastClickAt: number | null = null;
let owlSaid: [boolean, boolean] = [false, false];
let owlLastMove = "";
let owlMoveAnim: { name: string; t0: number } | null = null;
let owlBlinkUntil: number | null = null;
let owlPupilTarget: [number, number] | null = null;
let owlLeaveAt: { at: number; edgeX: number } | null = null;
let owlPendingGreet: { text: string; pose: string; ttlMs: number } | null = null;
let owlOpeningBubble: {
  text: string;
  ttlMs: number;
  at: number;
} | null = null;
let owlTickTimer: number | undefined;
let owlIdleLoopTimer: number | undefined;
let owlBubbleSeq = 1;

function fallbackPerchPoint(perch: OwlPerchId): OwlPoint {
  const { width: vw, height: vh } = windowViewport();
  switch (perch) {
    case "titlebar":
      return { x: Math.max(120, vw - 310), y: 37 };
    case "drives":
      return { x: 190, y: Math.min(vh - 160, 420) };
    case "pane":
      return { x: Math.round(vw * 0.45), y: 108 };
    case "home":
    default:
      return { x: Math.max(120, vw - 92), y: vh - 1 };
  }
}

export function resolveOwlPerchPoint(perch: OwlPerchId): OwlPoint {
  const r = owlPerchRects()[perch];
  if (r && r.w > 0 && r.h > 0) {
    // Feet anchored horizontally centered, 1px above the bar's bottom edge (`owl_companion.rs:104-107`)
    return { x: r.x + r.w / 2, y: r.y + r.h - 1 };
  }
  return fallbackPerchPoint(perch);
}

function followOwlPerch() {
  const f = owlFlight();
  const here = resolveOwlPerchPoint(owlPerch());
  if (f && !f.exit) {
    owlFlight.set({ ...f, to: here });
    return;
  }
  const m = owlMode();
  if (!f && (m === "home" || m === "perched")) {
    const cur = owlPos();
    if (!cur || Math.abs(cur.x - here.x) > 0.5 || Math.abs(cur.y - here.y) > 0.5) {
      owlPos.set(here);
    }
  }
}

export function registerOwlPerch(perch: OwlPerchId, rect: OwlPerchRect) {
  if (rect.w <= 0 || rect.h <= 0) return;
  const prev = owlPerchRects()[perch];
  if (
    prev &&
    Math.abs(prev.x - rect.x) < 1 &&
    Math.abs(prev.y - rect.y) < 1 &&
    Math.abs(prev.w - rect.w) < 1 &&
    Math.abs(prev.h - rect.h) < 1
  ) {
    return;
  }
  owlPerchRects.update((m) => ({ ...m, [perch]: rect }));
  if (owlPerch() === perch) {
    followOwlPerch();
  }
}

export function unregisterOwlPerch(perch: OwlPerchId) {
  owlPerchRects.update((m) => {
    if (!m[perch]) return m;
    const next = { ...m };
    delete next[perch];
    return next;
  });
}

/** `reduceMotion` is reactive in the app; tests and headless hosts may not provide it. */
export function owlReducedMotion(): boolean {
  try {
    return reduceMotion() === true;
  } catch {
    return false;
  }
}

function playOwlMove(name: string, now: number = Date.now()) {
  // Reduced motion: every expressive move collapses to a single blink (ADR 0039/0080).
  const n =
    owlReducedMotion() && name !== "takeoff" && name !== "land" && name !== "blink"
      ? "blink"
      : name;
  owlMoveAnim = { name: n, t0: now };
  ensureOwlTickLoop();
}

export function owlSay(
  text: string,
  ttlMs = 1400,
  now: number = Date.now(),
  opts?: { passive?: boolean },
) {
  const cur = owlBubble();
  if (cur && !cur.say) return;
  owlBubble.set({
    id: `owl-say-${owlBubbleSeq++}`,
    title: text,
    tone: "info",
    say: true,
    leftMs: ttlMs,
    openedAt: now,
    pausedSince: null,
    pausedTotal: 0,
    passive: opts?.passive === true,
  });
  owlBubbleLife.set(1);
  ensureOwlTickLoop();
}

export function dismissOwlBubble() {
  owlBubble.set(null);
  owlBubbleLife.set(0);
}

export function setOwlBubbleHovered(hovered: boolean, now: number = Date.now()) {
  const b = owlBubble();
  if (!b) return;
  if (hovered && b.pausedSince === null) {
    owlBubble.set({ ...b, pausedSince: now });
  } else if (!hovered && b.pausedSince !== null) {
    owlBubble.set({
      ...b,
      pausedTotal: b.pausedTotal + Math.max(0, now - b.pausedSince),
      pausedSince: null,
    });
  }
}

function setOwlPoseIfChanged(next: OwlPose): void {
  if (!owlPoseEqual(owlPose(), next)) {
    owlPose.set(next);
  }
}

function owlNeedsAnimation(): boolean {
  const b = owlBubble();
  const activeBubble =
    b !== null && Number.isFinite(b.leftMs) && b.pausedSince === null;
  // Every source of motion is explicit, so a resting owl (whatever its
  // emotion's static expression) requests no frames at all.
  return (
    owlFlight() !== null ||
    owlMoveAnim !== null ||
    owlBlinkUntil !== null ||
    owlLeaveAt !== null ||
    owlOpeningBubble !== null ||
    owlExprFrom !== null ||
    owlParticles().length > 0 ||
    activeBubble
  );
}

// --- Owl Companion 2.0: emotions, reactions, particles (ADR 0080) ---

function owlRich(): boolean {
  return owlMoodEnabled();
}

function owlPresent(): boolean {
  const m = owlMode();
  return showOwlCompanion() && m !== "hidden" && m !== "leaving";
}

/** Plumage actually drawn (Theme Ink while colourful plumage is off). */
export function owlActivePlumage(): OwlPlumageId {
  return owlColorful() ? owlPlumage() : "theme";
}

/** Palette for the live owl (and its Settings preview) over the given theme tokens. */
export function owlPaletteFor(tk: OwlPaletteTokens, plumage?: OwlPlumageId): OwlPalette {
  const pl = plumage ?? owlActivePlumage();
  return owlPalette(pl, tk, owlPlumageHueShift(pl, owlRainbowMode() && !owlReducedMotion(), owlHue()));
}

function owlTargetEmotion(now: number): OwlEmotion {
  const mood = owlMood();
  if (!owlRich()) return mood;
  const resting = owlRestingEmotion({
    streakMood: mood,
    heart: owlHeart(),
    idleMs: now - owlLastActivityAt,
    napping: owlNapping(),
  });
  return owlEffectiveEmotion(resting, owlFlash, now);
}

function owlCurrentExpression(now: number): OwlPose {
  const target = owlExpressionPose(owlEmotion());
  if (!owlExprFrom) return target;
  const t = (now - owlExprT0) / OWL_EXPRESSION_BLEND_MS;
  if (t >= 1 || t < 0) return target;
  return lerpOwlPose(owlExprFrom, target, cosineEase(t));
}

/** Re-evaluates the emotion; a change eases the face over 280 ms. Returns true on change. */
function refreshOwlEmotion(now: number): boolean {
  if (owlFlash && now >= owlFlash.until) owlFlash = null;
  const next = owlTargetEmotion(now);
  const prev = owlEmotion();
  if (next === prev) return false;
  owlExprFrom = owlReducedMotion() ? null : owlCurrentExpression(now);
  owlExprT0 = now;
  if (next === "sleepy") owlSleepSince = now;
  else if (prev === "sleepy") owlSleepSince = null;
  owlEmotion.set(next);
  return true;
}

function flashOwlEmotion(e: OwlEmotion, holdMs: number, now: number) {
  if (!owlRich()) return;
  owlFlash = { emotion: e, until: now + holdMs };
}

function commitOwlHeart(next: OwlHeart, now: number) {
  owlLastHeartAt = now;
  const cur = owlHeart();
  if (Math.abs(cur.warmth - next.warmth) > 1e-4 || Math.abs(cur.energy - next.energy) > 1e-4) {
    owlHeart.set(next);
  }
}

function emitOwlParticles(glyph: string | null, count: number, now: number) {
  if (!glyph || count <= 0 || !owlRich() || owlReducedMotion() || !owlPresent()) return;
  const fresh = makeOwlParticles(glyph, count, now, owlParticleSeq);
  owlParticleSeq += fresh.length;
  owlParticles.set([...owlParticles(), ...fresh].slice(-OWL_PARTICLE_MAX));
  owlFxClock.set(now);
  ensureOwlTickLoop();
}

function maybeOwlQuip(kind: OwlQuipKind, now: number, minGapMs = 30_000): boolean {
  if (!owlRich() || !owlQuips() || !owlPresent()) return false;
  if (now - owlLastQuipAt < minGapMs) return false;
  const cur = owlBubble();
  // Never talk over a notification or the poke lines ("Hoo… easy.").
  if (cur && (!cur.say || !cur.passive)) return false;
  owlLastQuipAt = now;
  owlSay(t(pickOwlQuip(kind, owlQuipSeq++)), 2200, now, { passive: true });
  return true;
}

function bumpOwlBond(now: number, minGapMs = 2000) {
  if (now - owlLastBondAt < minGapMs) return;
  owlLastBondAt = now;
  const before = owlBondLevel(owlBond());
  owlBond.set(owlBond() + 1);
  if (owlBondLevel(owlBond()) > before) {
    emitOwlParticles("♥", 3, now);
    maybeOwlQuip("bond", now, 0);
  }
  schedulePersistSettings();
}

function settleOwl(now: number) {
  owlPose.set(computeCurrentOwlPose(now));
  ensureOwlTickLoop();
}

/**
 * A gentle pet (context menu, double-click, resting the pointer on the owl,
 * or the Settings preview): warms its heart, cozy squint-nuzzle, a floating ♥.
 * A still-grumpy owl (mid poke streak) just scowls.
 */
export function petOwl(
  source: "menu" | "double" | "hover" | "settings" = "menu",
  now: number = Date.now(),
): boolean {
  if (!owlPresent()) return false;
  owlLastActivityAt = now;
  if (owlMood() !== "calm") {
    if (source !== "hover") {
      playOwlMove("scowl_stare", now);
      settleOwl(now);
    }
    return false;
  }
  owlLastPetAt = now;
  commitOwlHeart(nudgeOwlHeart(owlHeart(), source === "hover" ? 0.1 : 0.16, -0.02), now);
  if (owlNapping() && source === "hover") {
    // Stroking a napping owl: it smiles in its sleep and naps on.
    emitOwlParticles("♥", 1, now);
    bumpOwlBond(now, 4000);
    settleOwl(now);
    return true;
  }
  const wasNapping = owlNapping();
  if (wasNapping) owlNapping.set(false);
  flashOwlEmotion("cozy", 3800, now);
  playOwlMove(owlRich() ? "cozy_purr" : "nod", now);
  emitOwlParticles("♥", source === "hover" ? 1 : 2, now);
  bumpOwlBond(now, source === "hover" ? 4000 : 2000);
  maybeOwlQuip(wasNapping ? "wake" : "pet", now, source === "hover" ? 60_000 : 30_000);
  settleOwl(now);
  return true;
}

/** Plays a named trick (context menu / Settings "Preview trick"). */
export function playOwlTrick(move: string, now: number = Date.now()): boolean {
  if (!owlPresent() && !settingsOpen()) return false;
  owlLastActivityAt = now;
  if (owlNapping()) owlNapping.set(false);
  playOwlMove(move, now);
  emitOwlParticles(owlMoveGlyph(move), move === "celebrate" ? 3 : 1, now);
  flashOwlEmotion(move === "dizzy_wobble" ? "startled" : "happy", 2200, now);
  settleOwl(now);
  return true;
}

export function napOwl(now: number = Date.now()): boolean {
  if (!owlPresent() || owlNapping()) return false;
  owlFlash = null;
  owlNapping.set(true);
  playOwlMove("sleepy_yawn", now);
  maybeOwlQuip("nap", now, 0);
  owlNextIdleLifeAt = now + 2400;
  settleOwl(now);
  return true;
}

export function wakeOwl(now: number = Date.now(), quiet = false): boolean {
  const dozing = owlEmotion() === "sleepy";
  if (!owlNapping() && !dozing) return false;
  owlNapping.set(false);
  owlLastActivityAt = now;
  if (owlPresent()) {
    playOwlMove("stretch", now);
    flashOwlEmotion("happy", 2000, now);
    if (!quiet) maybeOwlQuip("wake", now, 0);
  }
  settleOwl(now);
  return true;
}

export function toggleOwlNap(now: number = Date.now()): boolean {
  return owlNapping() ? wakeOwl(now) : napOwl(now);
}

/** Pointer rests on / leaves the owl. Resting ~1.2 s counts as a gentle pet. */
export function setOwlHovered(hovered: boolean, now: number = Date.now()) {
  if (!hovered) {
    owlHoverSince = null;
    return;
  }
  owlHoverSince = now;
  owlLastActivityAt = now;
  if (!owlPresent() || !owlRich() || owlMood() !== "calm" || owlNapping()) return;
  if (owlMoveAnim === null && owlFlight() === null) {
    flashOwlEmotion("curious", 1600, now);
    settleOwl(now);
  }
}

/** Reacts to a notification (pushToast): pride on wins, a gasp on errors. */
export function owlReactToNotice(
  title: string,
  tone: "info" | "ok" | "warn" | "danger",
  now: number = Date.now(),
): OwlNoticeKind | null {
  if (!owlRich() || !owlPresent()) return null;
  owlLastActivityAt = now;
  const kind = classifyOwlNotice(title, tone);
  if (owlMood() !== "calm") return kind;
  if (now - owlLastReactAt < 650) return kind; // coalesce bursts
  if (owlNapping()) {
    if (kind !== "error" && kind !== "triumph") return kind; // naps through small stuff
    owlNapping.set(false);
  }
  owlLastReactAt = now;
  const r = owlReactionFor(kind);
  commitOwlHeart(nudgeOwlHeart(owlHeart(), r.warmth, r.energy), now);
  flashOwlEmotion(r.emotion, r.holdMs, now);
  if (r.move && owlFlight() === null) playOwlMove(r.move, now);
  emitOwlParticles(r.glyph, r.glyphs, now);
  if (kind === "triumph") bumpOwlBond(now, 20_000);
  if (r.quip) maybeOwlQuip(r.quip, now);
  settleOwl(now);
  return kind;
}

function owlAvailablePerches(): OwlPerchId[] {
  const order: OwlPerchId[] = ["titlebar", "pane", "drives", "home"];
  return order.filter(
    (p) =>
      p !== owlPerch() &&
      (p === "home" || p === "titlebar" || Boolean(owlPerchRects()[p])),
  );
}

export function flyOwlToRandomPerch(now: number = Date.now()): OwlPerchId | null {
  if (!owlPresent()) return null;
  const available = owlAvailablePerches();
  if (available.length === 0) return null;
  const next = available[Math.floor(Math.random() * available.length)];
  owlLastActivityAt = now;
  if (owlNapping()) owlNapping.set(false);
  flyOwlTo(next, { now });
  return next;
}

function computeCurrentOwlPose(now: number): OwlPose {
  refreshOwlEmotion(now);
  const p = owlCurrentExpression(now);
  p.opacity = 1;
  if (owlPupilTarget) {
    p.pupil = [owlPupilTarget[0], owlPupilTarget[1]];
  }
  if (owlBlinkUntil !== null && !owlNapping()) {
    const left = Math.max(0, owlBlinkUntil - now);
    const t = Math.max(0, Math.min(1, 1 - left / 150));
    const lid = Math.min(t * 2, 1, (1 - t) * 2);
    p.lidL = Math.max(p.lidL, lid);
    p.lidR = Math.max(p.lidR, lid);
  }
  if (owlMoveAnim) {
    const dur = moveDurMs(owlMoveAnim.name);
    const t = Math.max(0, Math.min(1, (now - owlMoveAnim.t0) / dur));
    applyMovePose(owlMoveAnim.name, t, p);
  }
  const f = owlFlight();
  if (f) {
    const ms = Math.max(0, now - f.t0);
    const r = flapDeg((ms / f.flapMs) % 1);
    p.wingL = r;
    p.wingR = r;
    p.wingScale = 1;
    p.wingOpacity = Math.max(0, Math.min(1, ms / 120));
    p.lidL = 0;
    p.lidR = 0;
  }
  const m = owlMode();
  if (m === "hidden" || (!showOwlCompanion() && m !== "leaving")) {
    p.opacity = 0;
  }
  return p;
}

export function beginOwlExitFlight(
  edgeX: number,
  angry: boolean,
  now: number = Date.now(),
) {
  if (!angry) {
    dismissOwlBubble();
  }
  const from = owlPos();
  if (!from) {
    owlMode.set("hidden");
    owlFlight.set(null);
    return;
  }
  const to: OwlPoint = { x: edgeX, y: Math.max(60, from.y - 90) };
  const { c1, c2 } = buildFlightArc(from, to);
  batch(() => {
    owlFlight.set({
      from,
      c1,
      c2,
      to,
      t0: now,
      durMs: angry ? 650 : 800,
      exit: true,
      accel: angry,
      flapMs: angry ? 180 : 260,
    });
    owlMode.set("leaving");
  });
  playOwlMove("takeoff", now);
  owlPose.set(computeCurrentOwlPose(now));
  ensureOwlTickLoop();
}

export function flyOwlTo(
  target: OwlPerchId,
  opts?: { instant?: boolean; fromPoint?: OwlPoint; now?: number },
) {
  const now = opts?.now ?? Date.now();
  const to = resolveOwlPerchPoint(target);
  owlHoverSince = null;
  const reduced = owlReducedMotion();
  if (opts?.instant || !showOwlCompanion() || reduced) {
    batch(() => {
      owlFlight.set(null);
      owlBank.set(0);
      owlPerch.set(target);
      owlPos.set(to);
      owlMode.set(target === "home" ? "home" : "perched");
    });
    if (reduced && showOwlCompanion() && owlPendingGreet) {
      // Reduced motion: no flight, the greeting simply appears at the perch.
      const g = owlPendingGreet;
      owlPendingGreet = null;
      owlOpeningBubble = { text: g.text, ttlMs: g.ttlMs, at: now + 120 };
      ensureOwlTickLoop();
    }
    owlPose.set(computeCurrentOwlPose(now));
    return;
  }
  const from = opts?.fromPoint ?? owlPos() ?? resolveOwlPerchPoint(owlPerch());
  const { c1, c2, dist } = buildFlightArc(from, to);
  if (dist < 2) {
    batch(() => {
      owlFlight.set(null);
      owlBank.set(0);
      owlPerch.set(target);
      owlPos.set(to);
      owlMode.set(target === "home" ? "home" : "perched");
    });
    playOwlMove("land", now);
    owlPose.set(computeCurrentOwlPose(now));
    return;
  }
  const flapMs = 240 + Math.floor(Math.random() * 120);
  batch(() => {
    owlPerch.set(target);
    owlPos.set(from);
    owlFlight.set({
      from,
      c1,
      c2,
      to,
      t0: now,
      durMs: flightDurMs(dist),
      exit: false,
      accel: false,
      flapMs,
    });
    owlMode.set("flying");
  });
  playOwlMove("takeoff", now);
  owlPose.set(computeCurrentOwlPose(now));
  ensureOwlTickLoop();
}

export function setOwlCompanionEnabled(
  enabled: boolean,
  now: number = Date.now(),
) {
  if (enabled) {
    const truce = owlHuffed();
    const home = resolveOwlPerchPoint("home");
    const vw = windowViewport().width;
    const spawn: OwlPoint = {
      x: Math.max(vw + 60, home.x + 120),
      y: Math.max(60, home.y - 140),
    };
    owlLeaveAt = null;
    owlOpeningBubble = null;
    owlLastClickAt = null;
    owlSaid = [false, false];
    owlPendingGreet = {
      text: truce
        ? t("…Fine. Truce.")
        : t("Hoo! I'll keep you posted."),
      pose: truce ? "bow" : owlRich() ? "wing_wave" : "wave",
      ttlMs: 2200,
    };
    owlLastActivityAt = now;
    owlFlash = !truce && owlRich() ? { emotion: "happy", until: now + 4000 } : null;
    batch(() => {
      showOwlCompanion.set(true);
      owlHuffed.set(false);
      owlStreak.set(0);
      owlMood.set("calm");
      owlNapping.set(false);
    });
    flyOwlTo("home", { fromPoint: spawn, now });
    if (owlIdleLoopWanted) startOwlIdleLoop();
    schedulePersistSettings();
  } else {
    owlPendingGreet = null;
    owlOpeningBubble = null;
    owlLeaveAt = null;
    owlHoverSince = null;
    owlParticles.set([]);
    showOwlCompanion.set(false);
    const cur = owlPos();
    const vw = windowViewport().width;
    const edgeX = cur && cur.x <= vw / 2 ? -80 : vw + 80;
    if (cur) {
      beginOwlExitFlight(edgeX, false, now);
    } else {
      owlMode.set("hidden");
    }
    schedulePersistSettings();
  }
}

export function clickOwl(now: number = Date.now()): boolean {
  if (!showOwlCompanion() || owlMode() === "leaving") return false;
  const prevClickAt = owlLastClickAt;
  const quick = owlLastClickAt !== null && now - owlLastClickAt < 700;
  const nextStreak = quick ? owlStreak() + 1 : 1;
  owlLastClickAt = now;
  owlLastActivityAt = now;
  const nextMood = moodForStreak(nextStreak);
  batch(() => {
    owlStreak.set(nextStreak);
    owlMood.set(nextMood);
  });

  if (nextStreak >= 16) {
    // Huff exit: stomp + shout -> 700ms pause -> accelerated off-screen exit flight
    owlPendingGreet = null;
    owlOpeningBubble = null;
    const cur = owlPos();
    const vw = windowViewport().width;
    const edgeX = cur ? (cur.x > vw / 2 ? vw + 80 : -80) : vw + 80;
    batch(() => {
      owlMode.set("leaving");
      owlHuffed.set(true);
      showOwlCompanion.set(false);
      owlNapping.set(false);
      owlParticles.set([]);
    });
    owlFlash = null;
    owlHoverSince = null;
    commitOwlHeart({ ...owlHeart(), warmth: Math.min(owlHeart().warmth, 0.1) }, now);
    playOwlMove("stomp", now);
    owlSay(t("That's it. I'm out!"), 2400, now);
    owlLeaveAt = { at: now + 700, edgeX };
    owlPose.set(computeCurrentOwlPose(now));
    schedulePersistSettings();
    ensureOwlTickLoop();
    return true;
  }

  const m = owlMode();
  if (m !== "home" && m !== "perched") {
    owlPose.set(computeCurrentOwlPose(now));
    return false;
  }

  if (nextMood === "angry") {
    if (!owlSaid[1]) {
      owlSaid[1] = true;
      owlSay(t("Stop it!"), 1400, now);
      emitOwlParticles("!", 2, now);
    }
    commitOwlHeart(nudgeOwlHeart(owlHeart(), -0.04, 0.04), now);
    playOwlMove("stomp", now);
  } else if (nextMood === "annoyed") {
    if (!owlSaid[0]) {
      owlSaid[0] = true;
      owlSay(t("Hoo… easy."), 1400, now);
      emitOwlParticles("!", 1, now);
    }
    commitOwlHeart(nudgeOwlHeart(owlHeart(), -0.03, 0.03), now);
    playOwlMove("huff", now);
  } else if (owlNapping()) {
    // A click wakes a napping owl instead of a trick.
    wakeOwl(now);
    return false;
  } else if (
    owlRich() &&
    nextStreak === 2 &&
    prevClickAt !== null &&
    now - prevClickAt < 380
  ) {
    // Double-click is a gentle pet, not a poke.
    petOwl("double", now);
    return false;
  } else {
    const pool = owlRich() ? OWL_RICH_CLICK_POOL : CLICK_MOVE_POOL;
    const mv = pickMove(pool, owlLastMove);
    owlLastMove = mv;
    playOwlMove(mv, now);
    if (owlRich() && nextStreak <= 3) {
      commitOwlHeart(nudgeOwlHeart(owlHeart(), 0.03, 0.03), now);
      flashOwlEmotion("happy", 1800, now);
      emitOwlParticles(owlMoveGlyph(mv), 1, now);
    }
  }
  owlPose.set(computeCurrentOwlPose(now));
  ensureOwlTickLoop();
  return false;
}

export function coolDownOwl(now: number = Date.now()): boolean {
  if (owlStreak() === 0) return false;
  if (owlLastClickAt === null || now - owlLastClickAt >= 2500) {
    const was = owlMood();
    owlSaid = [false, false];
    batch(() => {
      owlStreak.set(0);
      owlMood.set("calm");
    });
    if (was !== "calm" && owlMode() !== "leaving" && owlMode() !== "hidden") {
      owlFlash = null;
      playOwlMove("phew", now);
    }
    owlPose.set(computeCurrentOwlPose(now));
    return true;
  }
  return false;
}

let lastOwlPointerTs = 0;

export function updateOwlPointer(x: number, y: number) {
  if (!showOwlCompanion()) {
    if (owlPupilTarget !== null) {
      owlPupilTarget = null;
      setOwlPoseIfChanged(computeCurrentOwlPose(Date.now()));
    }
    return;
  }
  // The pointer moving again wakes an owl that dozed off on its own (not a chosen nap).
  if (owlEmotion() === "sleepy" && !owlNapping() && owlPresent()) {
    const nowMs = Date.now();
    owlLastActivityAt = nowMs;
    wakeOwl(nowMs, true);
  }
  const mode = owlMode();
  if (mode === "flying" || mode === "leaving") {
    if (owlPupilTarget !== null) {
      owlPupilTarget = null;
      setOwlPoseIfChanged(computeCurrentOwlPose(Date.now()));
    }
    return;
  }
  const pos = owlPos();
  if (!pos) return;
  const hx = pos.x;
  const hy = pos.y - OWL_H * 0.62;
  const dx = x - hx;
  const dy = y - hy;
  // Pure-arithmetic bounding-box fast path (FE-06): 95% of far pointer moves do
  // zero Math.hypot and zero Date.now() work.
  if (Math.abs(dx) >= 150 || Math.abs(dy) >= 200) {
    if (owlPupilTarget !== null) {
      const nowMs = Date.now();
      owlLastActivityAt = nowMs;
      owlPupilTarget = null;
      setOwlPoseIfChanged(computeCurrentOwlPose(nowMs));
    }
    return;
  }
  const nowMs = Date.now();
  owlLastActivityAt = nowMs;
  if (nowMs - lastOwlPointerTs < 16 && owlPupilTarget !== null) {
    return;
  }
  lastOwlPointerTs = nowMs;
  const d = Math.hypot(dx, dy);
  if (d < 140) {
    const k = Math.min(1, d / 60) * 10;
    const nextPx = Math.round(((dx / Math.max(1, d)) * k) * 4) / 4;
    const nextPy = Math.round(((dy / Math.max(1, d)) * k * 0.8) * 4) / 4;
    if (
      owlPupilTarget &&
      owlPupilTarget[0] === nextPx &&
      owlPupilTarget[1] === nextPy
    ) {
      return;
    }
    owlPupilTarget = [nextPx, nextPy];
    setOwlPoseIfChanged(computeCurrentOwlPose(nowMs));
  } else if (owlPupilTarget !== null) {
    owlPupilTarget = null;
    setOwlPoseIfChanged(computeCurrentOwlPose(nowMs));
  }
}

export function stepOwl(now: number = Date.now()): boolean {
  followOwlPerch();

  // Angry exit: 700ms stomp finished -> take off!
  if (owlLeaveAt && now >= owlLeaveAt.at) {
    const edgeX = owlLeaveAt.edgeX;
    owlLeaveAt = null;
    beginOwlExitFlight(edgeX, true, now);
  }

  // 120ms settle after landing -> open greeting bubble
  if (owlOpeningBubble && now >= owlOpeningBubble.at) {
    const { text, ttlMs } = owlOpeningBubble;
    owlOpeningBubble = null;
    owlSay(text, ttlMs, now);
  }

  // Advance cubic Bézier flight
  const f = owlFlight();
  if (f) {
    const rawT = Math.max(0, Math.min(1, (now - f.t0) / f.durMs));
    const e = f.accel ? rawT * rawT : cosineEase(rawT);
    const x = cubicBezier(f.from.x, f.c1.x, f.c2.x, f.to.x, e);
    const y = cubicBezier(f.from.y, f.c1.y, f.c2.y, f.to.y, e);
    const prev = owlPos() ?? f.from;
    const vx = Math.max(-12, Math.min(12, (x - prev.x) * 1.6));
    const nextBank = owlBank() + (vx - owlBank()) * 0.2;

    if (rawT >= 1) {
      batch(() => {
        owlFlight.set(null);
        owlBank.set(0);
        if (f.exit) {
          owlPos.set(null);
          owlMode.set("hidden");
          dismissOwlBubble();
        } else {
          owlPos.set({ x: f.to.x, y: f.to.y });
          owlMode.set(owlPerch() === "home" ? "home" : "perched");
        }
      });
      if (!f.exit) {
        playOwlMove("land", now);
        if (owlPendingGreet) {
          const g = owlPendingGreet;
          owlPendingGreet = null;
          playOwlMove(g.pose, now);
          owlOpeningBubble = { text: g.text, ttlMs: g.ttlMs, at: now + 120 };
        }
      }
    } else {
      batch(() => {
        owlBank.set(nextBank);
        owlPos.set({ x, y });
      });
    }
  }

  if (owlBlinkUntil !== null && now >= owlBlinkUntil) {
    owlBlinkUntil = null;
  }
  if (owlMoveAnim && now - owlMoveAnim.t0 > moveDurMs(owlMoveAnim.name)) {
    owlMoveAnim = null;
  }

  const b = owlBubble();
  if (b) {
    if (bubbleExpired(b, now)) {
      dismissOwlBubble();
    } else {
      owlBubbleLife.set(bubbleLife(b, now));
    }
  }

  // Expression blend finished.
  if (owlExprFrom && now - owlExprT0 >= OWL_EXPRESSION_BLEND_MS) {
    owlExprFrom = null;
  }

  // Floating marks: advance their clock, drop the finished ones.
  const parts = owlParticles();
  if (parts.length > 0) {
    const alive = parts.filter((pt) => !owlParticleFrame(pt, now).done);
    if (alive.length !== parts.length) owlParticles.set(alive);
    owlFxClock.set(now);
  }

  // Spectrum shift: hues drift only while something animates.
  if (owlActivePlumage() !== "theme" && owlRainbowMode() && !owlReducedMotion()) {
    if (owlLastHueStepAt !== null) {
      const dt = Math.max(0, Math.min(64, now - owlLastHueStepAt));
      if (dt > 0) owlHue.set((owlHue() + dt * OWL_HUE_DEG_PER_MS) % 360);
    }
    owlLastHueStepAt = now;
  }

  setOwlPoseIfChanged(computeCurrentOwlPose(now));
  return owlNeedsAnimation();
}

function ensureOwlTickLoop() {
  if (owlTickTimer !== undefined || !owlNeedsAnimation()) return;
  owlTickTimer = setInterval(() => {
    const busy = stepOwl(Date.now());
    if (!busy && owlTickTimer !== undefined) {
      clearInterval(owlTickTimer);
      owlTickTimer = undefined;
      owlLastHueStepAt = null;
    }
  }, 16);
}

let owlNextBlinkAt = Date.now() + 3500;
let owlNextRestAt = Date.now() + 45000;

export function startOwlIdleLoop() {
  owlIdleLoopWanted = true;
  if (owlIdleLoopTimer !== undefined) return;
  owlIdleLoopTimer = setInterval(() => owlIdleTick(Date.now()), 500);
}

function stopOwlIdleLoop() {
  if (owlIdleLoopTimer !== undefined) {
    clearInterval(owlIdleLoopTimer);
    owlIdleLoopTimer = undefined;
  }
}

/** One 500 ms idle pulse: cool-down, heart drift, emotion drift, blink, idle life, rest hops. */
export function owlIdleTick(now: number = Date.now()) {
  coolDownOwl(now);
  if (!showOwlCompanion() || owlMode() === "hidden" || owlMode() === "leaving") {
    // Hidden owl: no timers at all; `setOwlCompanionEnabled(true)` re-arms the pulse.
    if (owlMode() === "hidden" && owlStreak() === 0 && owlTickTimer === undefined) {
      stopOwlIdleLoop();
    }
    return;
  }
  if (now - owlLastHeartAt >= 5000) {
    commitOwlHeart(decayOwlHeart(owlHeart(), now - owlLastHeartAt), now);
  }
  if (refreshOwlEmotion(now)) {
    settleOwl(now);
  }
  if (
    owlHoverSince !== null &&
    now - owlHoverSince >= 1200 &&
    now - owlLastPetAt >= 3500 &&
    owlMood() === "calm" &&
    owlFlight() === null
  ) {
    petOwl("hover", now);
  }
  if (now >= owlNextBlinkAt && owlFlight() === null && !owlNapping()) {
    owlBlinkUntil = now + 150;
    owlNextBlinkAt = now + 3000 + Math.floor(Math.random() * 4000);
    ensureOwlTickLoop();
  }
  // Idle life: a breath, a glance, a doze bob — sparse, and never under reduced motion.
  if (
    owlRich() &&
    !owlReducedMotion() &&
    now >= owlNextIdleLifeAt &&
    owlFlight() === null &&
    owlMoveAnim === null &&
    owlStreak() === 0
  ) {
    const e = owlEmotion();
    if (e === "sleepy") {
      const deep = owlSleepSince !== null && now - owlSleepSince > OWL_DEEP_SLEEP_MS;
      if (!deep) {
        playOwlMove("doze_bob", now);
        emitOwlParticles("z", 1, now);
      }
      owlNextIdleLifeAt = now + 3800 + Math.floor(Math.random() * 1800);
    } else if (owlBubble() === null) {
      const pool =
        e === "cozy"
          ? ["breathe", "breathe", "cozy_purr"]
          : ["breathe", "glance", "double_blink", "curious_peek", "tilt"];
      const mv = pickMove(pool, owlLastMove);
      owlLastMove = mv;
      playOwlMove(mv, now);
      owlNextIdleLifeAt = now + (e === "cozy" ? 9000 : 12000) + Math.floor(Math.random() * 10000);
    } else {
      owlNextIdleLifeAt = now + 4000;
    }
  }
  if (
    now >= owlNextRestAt &&
    owlFlight() === null &&
    owlBubble() === null &&
    owlStreak() === 0 &&
    !owlNapping() &&
    owlEmotion() !== "sleepy"
  ) {
    owlNextRestAt = now + 45000 + Math.floor(Math.random() * 45000);
    if (owlFlyToTarget() && Math.random() < 0.35) {
      const available = owlAvailablePerches();
      if (available.length > 0) {
        const next = available[Math.floor(Math.random() * available.length)];
        flyOwlTo(next, { now });
        return;
      }
    }
    const restMoves = ["tilt", "look", "ruffle", "stretch"];
    const mv = pickMove(restMoves, owlLastMove);
    owlLastMove = mv;
    playOwlMove(mv, now);
  }
}

/** Test hook: whether the idle pulse / frame loop are currently armed. */
export function owlTimersArmed(): { idle: boolean; tick: boolean } {
  return { idle: owlIdleLoopTimer !== undefined, tick: owlTickTimer !== undefined };
}

/** Test hook: pretend the pointer and files have been quiet since `at`. */
export function setOwlLastActivityForTest(at: number) {
  owlLastActivityAt = at;
}

export function resetOwlStateForTest() {
  if (owlTickTimer !== undefined) {
    clearInterval(owlTickTimer);
    owlTickTimer = undefined;
  }
  owlLastClickAt = null;
  owlSaid = [false, false];
  owlLastMove = "";
  owlMoveAnim = null;
  owlBlinkUntil = null;
  owlPupilTarget = null;
  owlLeaveAt = null;
  owlPendingGreet = null;
  owlOpeningBubble = null;
  owlFlash = null;
  owlExprFrom = null;
  owlHoverSince = null;
  owlLastPetAt = Number.NEGATIVE_INFINITY;
  owlLastQuipAt = Number.NEGATIVE_INFINITY;
  owlLastReactAt = Number.NEGATIVE_INFINITY;
  owlLastBondAt = Number.NEGATIVE_INFINITY;
  owlLastActivityAt = Date.now();
  owlLastHeartAt = Date.now();
  owlNextIdleLifeAt = Date.now() + 9000;
  owlSleepSince = null;
  owlLastHueStepAt = null;
  batch(() => {
    owlEmotion.set("calm");
    owlHeart.set({ ...OWL_HEART_REST });
    owlNapping.set(false);
    owlParticles.set([]);
    owlHue.set(0);
    showOwlCompanion.set(true);
    owlHuffed.set(false);
    owlMode.set("home");
    owlPerch.set("home");
    owlMood.set("calm");
    owlStreak.set(0);
    owlBank.set(0);
    owlFlight.set(null);
    owlBubble.set(null);
    owlBubbleLife.set(0);
    owlPos.set(resolveOwlPerchPoint("home"));
    owlPose.set(defaultOwlPose());
  });
}


export function pokeOwl(movePerch = false) {
  if (movePerch) {
    const order: OwlPerchId[] = ["home", "titlebar", "drives", "pane"];
    const cur = owlPerch();
    const idx = order.indexOf(cur);
    const next = order[(idx + 1) % order.length];
    flyOwlTo(next);
  } else {
    clickOwl();
  }
}

owlHooks.followPerch = followOwlPerch;
owlHooks.onPointer = updateOwlPointer;
owlHooks.onNotice = (title, tone) => owlReactToNotice(title, tone);
owlHooks.onStartIdleLoop = () => startOwlIdleLoop();
owlHooks.onHide = () => owlPos.set(null);

if (backendLive() && showOwlCompanion()) {
  startOwlIdleLoop();
}
