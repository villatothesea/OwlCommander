import {
  expect,
  open,
  test } from "nsh/test";
import {
  applyMovePose,
  classifyOwlNotice,
  decayOwlHeart,
  defaultOwlPose,
  isOwlPlumage,
  lerpOwlPose,
  makeOwlParticles,
  moveDurMs,
  OWL_BOND_THRESHOLDS,
  OWL_EMOTIONS,
  OWL_H,
  OWL_HEART_REST,
  OWL_MOVES,
  OWL_PARTICLE_MAX,
  OWL_PLUMAGES,
  OWL_QUIPS,
  OWL_TRICKS,
  OWL_W,
  owlBondLevel,
  owlBondProgress,
  owlEffectiveEmotion,
  owlExpressionPose,
  owlPalette,
  owlParticleFrame,
  owlPlumageHueShift,
  owlReactionFor,
  owlRestingEmotion,
  rotateHue,
  type OwlPaletteTokens,
  type OwlPose,
  } from "./src/owlCompanion";
import {
  applySettingsObject,
  buildSettingsSnapshot,
  owlBond,
  owlColorful,
  owlHuffed,
  owlMode,
  owlMood,
  owlMoodEnabled,
  owlPlumage,
  owlQuips,
  owlRainbowMode,
  owlStreak,
  showOwlCompanion,
  updateOwlPointer,
} from "./src/state";
import {
  clickOwl,
  coolDownOwl,
  napOwl,
  owlBubble,
  owlEmotion,
  owlHeart,
  owlHue,
  owlIdleTick,
  owlNapping,
  owlParticles,
  owlReactToNotice,
  owlTimersArmed,
  petOwl,
  playOwlTrick,
  resetOwlStateForTest,
  setOwlCompanionEnabled,
  setOwlLastActivityForTest,
  startOwlIdleLoop,
  stepOwl,
  wakeOwl,
} from "./src/owlCompanionState";

const NEW_MOVES = [
  "wing_wave",
  "happy_dance",
  "celebrate",
  "cozy_purr",
  "sleepy_yawn",
  "doze_bob",
  "curious_peek",
  "dizzy_wobble",
  "double_blink",
  "shy_tuck",
  "gasp",
  "scowl_stare",
  "proud_puff",
  "breathe",
  "glance",
];

/** Visible deviation of a pose from rest (wings only count while shown). */
function poseDelta(p: OwlPose): number {
  const d = defaultOwlPose();
  return (
    Math.abs(p.lidL - d.lidL) +
    Math.abs(p.lidR - d.lidR) +
    Math.abs(p.brow - d.brow) +
    Math.abs(p.pupil[0]) +
    Math.abs(p.pupil[1]) +
    Math.abs(p.pupilScale - 1) +
    Math.abs(p.tilt) +
    Math.abs(p.headDy) +
    Math.abs(p.headSy - 1) +
    Math.abs(p.rot) +
    Math.abs(p.tx) +
    Math.abs(p.ty) +
    Math.abs(p.scale[0] - 1) +
    Math.abs(p.scale[1] - 1) +
    p.wingOpacity
  );
}

const LIGHT: OwlPaletteTokens = {
  dark: false,
  text: "#1c1c1c",
  surface: "#f4f4f4",
  raised: "#ffffff",
  bg: "#fafafa",
  folder: "#e8b04a",
  danger: "#d33f3f",
  accent: "#2f6fed",
};
const DARK: OwlPaletteTokens = { ...LIGHT, dark: true, text: "#e8e8e8", bg: "#141414", surface: "#1d1d1d" };

test("Owl 2.0 choreography: every new move animates and settles back to rest", () => {
  // Geometry contract stays exact.
  expect(OWL_W).toBe(46);
  expect(OWL_H).toBe(29);
  for (const m of NEW_MOVES) {
    expect(OWL_MOVES).toContain(m);
    expect(moveDurMs(m)).toBeGreaterThan(300);
    const mid = defaultOwlPose();
    applyMovePose(m, 0.37, mid);
    expect(poseDelta(mid)).toBeGreaterThan(0.01);
  }
  // Moves that end awake return to rest exactly.
  for (const m of NEW_MOVES.filter((n) => n !== "doze_bob" && n !== "sleepy_yawn")) {
    const end = defaultOwlPose();
    applyMovePose(m, 1, end);
    expect(poseDelta(end)).toBeLessThan(1e-6);
  }
  // Sleepy moves end with heavy lids (the sleepy expression continues them).
  const yawn = defaultOwlPose();
  applyMovePose("sleepy_yawn", 1, yawn);
  expect(yawn.lidL).toBeGreaterThan(0.5);
  // Brief aliases resolve to the original moves; legacy moves are untouched.
  expect(moveDurMs("happy_hop")).toBe(moveDurMs("hop"));
  expect(moveDurMs("curious_tilt")).toBe(moveDurMs("tilt"));
  expect(moveDurMs("hop")).toBe(520);
  expect(moveDurMs("stomp")).toBe(620);
  for (const tr of OWL_TRICKS) expect(OWL_MOVES).toContain(tr.id);
});

test("Owl 2.0 emotions: resting table, flash precedence, heart decay, expression blend", () => {
  expect(OWL_EMOTIONS).toHaveLength(9);
  const rest = OWL_HEART_REST;
  expect(owlRestingEmotion({ streakMood: "calm", heart: rest, idleMs: 0, napping: false })).toBe("calm");
  expect(owlRestingEmotion({ streakMood: "calm", heart: { warmth: 0.9, energy: 0.5 }, idleMs: 0, napping: false })).toBe("cozy");
  expect(owlRestingEmotion({ streakMood: "calm", heart: rest, idleMs: 200_000, napping: false })).toBe("sleepy");
  expect(owlRestingEmotion({ streakMood: "calm", heart: rest, idleMs: 0, napping: true })).toBe("sleepy");
  expect(owlRestingEmotion({ streakMood: "annoyed", heart: rest, idleMs: 0, napping: true })).toBe("annoyed");
  expect(owlRestingEmotion({ streakMood: "angry", heart: rest, idleMs: 0, napping: false })).toBe("angry");

  // A flash colours a calm owl until it expires; poke annoyance always wins.
  const flash = { emotion: "proud" as const, until: 1000 };
  expect(owlEffectiveEmotion("calm", flash, 500)).toBe("proud");
  expect(owlEffectiveEmotion("calm", flash, 1000)).toBe("calm");
  expect(owlEffectiveEmotion("angry", flash, 500)).toBe("angry");

  // Heart drifts back toward rest, halving the distance per half-life.
  const warm = { warmth: 0.9, energy: 0.6 };
  const half = decayOwlHeart(warm, 120_000);
  expect(Math.abs(half.warmth - (rest.warmth + (0.9 - rest.warmth) / 2))).toBeLessThan(1e-9);
  expect(decayOwlHeart(warm, 0)).toEqual(warm);

  // Expressions: angry keeps the legacy red-eye brow; cozy squints; calm is rest.
  expect(owlExpressionPose("angry").eyeAngry).toBe(true);
  expect(owlExpressionPose("angry").brow).toBe(1);
  expect(owlExpressionPose("annoyed").brow).toBe(0.55);
  expect(owlExpressionPose("cozy").lidL).toBeGreaterThan(0.4);
  expect(poseDelta(owlExpressionPose("calm"))).toBe(0);
  const halfway = lerpOwlPose(owlExpressionPose("calm"), owlExpressionPose("sleepy"), 0.5);
  expect(Math.abs(halfway.lidL - 0.4)).toBeLessThan(1e-9);
});

test("Owl 2.0 reactions, bond, particles and quips are pure and bounded", () => {
  expect(classifyOwlNotice("Copied 3 items", "ok")).toBe("triumph");
  expect(classifyOwlNotice("Verified checksum manifest", "ok")).toBe("triumph");
  expect(classifyOwlNotice("Safe to remove hardware", "ok")).toBe("triumph");
  expect(classifyOwlNotice("Connected to peer", "ok")).toBe("triumph");
  expect(classifyOwlNotice("Refreshed", "ok")).toBe("success");
  expect(classifyOwlNotice("Delete failed", "danger")).toBe("error");
  expect(classifyOwlNotice("Destination is read-only", "warn")).toBe("alert");
  expect(classifyOwlNotice("Selected all 4 items", "info")).toBe("info");
  expect(owlReactionFor("triumph").emotion).toBe("proud");
  expect(owlReactionFor("error").emotion).toBe("startled");
  expect(owlReactionFor("error").glyph).toBe("!");
  expect(owlReactionFor("info").quip).toBe(null);

  expect(owlBondLevel(0)).toBe(0);
  expect(owlBondLevel(OWL_BOND_THRESHOLDS[2])).toBe(2);
  expect(owlBondLevel(10_000)).toBe(OWL_BOND_THRESHOLDS.length - 1);
  expect(owlBondLevel(Number.NaN)).toBe(0);
  expect(owlBondProgress(0)).toBe(0);
  expect(owlBondProgress(10_000)).toBe(1);

  const ps = makeOwlParticles("♥", 99, 1000, 1);
  expect(ps).toHaveLength(OWL_PARTICLE_MAX);
  const first = ps[0];
  expect(owlParticleFrame(first, first.t0).opacity).toBe(0);
  const mid = owlParticleFrame(first, first.t0 + first.durMs * 0.4);
  expect(mid.opacity).toBe(1);
  expect(mid.y).toBeLessThan(0);
  expect(owlParticleFrame(first, first.t0 + first.durMs).done).toBe(true);
  expect(makeOwlParticles("z", 1, 0, 1)[0].durMs).toBeGreaterThan(first.durMs);

  for (const lines of Object.values(OWL_QUIPS)) expect(lines.length).toBeGreaterThan(0);
});

test("Owl 2.0 plumage: Theme Ink matches the classic palette, colourways adapt and shimmer", () => {
  expect(OWL_PLUMAGES.map((p) => p.id)).toEqual(["theme", "aurora", "sakura", "cobalt", "emerald", "amber", "rainbow"]);
  expect(isOwlPlumage("sakura")).toBe(true);
  expect(isOwlPlumage("neon")).toBe(false);

  // Theme Ink is exactly the pre-2.0 tinting (body = text, pupil = text on light / bg on dark).
  const ink = owlPalette("theme", LIGHT);
  expect(ink.body).toBe(LIGHT.text);
  expect(ink.pupil).toBe(LIGHT.text);
  expect(ink.eye).toBe(LIGHT.raised);
  expect(ink.glow).toBe(LIGHT.accent);
  expect(owlPalette("theme", DARK).pupil).toBe(DARK.bg);
  expect(owlPalette("theme", LIGHT, 90)).toEqual(ink); // ink never shifts

  // Every colourway is distinct; cobalt lifts its body on dark themes for contrast.
  const bodies = new Set(OWL_PLUMAGES.map((p) => owlPalette(p.id, LIGHT).body));
  expect(bodies.size).toBe(OWL_PLUMAGES.length);
  expect(owlPalette("cobalt", DARK).body).not.toBe(owlPalette("cobalt", LIGHT).body);
  expect(owlPalette("sakura", DARK).body).toBe(owlPalette("sakura", LIGHT).body);

  // Hue maths: a full turn is identity; Spectrum Shift follows the hue clock.
  expect(rotateHue("#1d9a96", 360)).toBe("#1d9a96");
  expect(rotateHue("#1d9a96", 120)).not.toBe("#1d9a96");
  expect(owlPalette("rainbow", LIGHT, 0).body).not.toBe(owlPalette("rainbow", LIGHT, 180).body);
  expect(owlPlumageHueShift("theme", true, 90)).toBe(0);
  expect(owlPlumageHueShift("aurora", false, 90)).toBe(0);
  expect(Math.abs(owlPlumageHueShift("aurora", true, 90) - 12)).toBeLessThan(1e-9);
  expect(owlPlumageHueShift("rainbow", false, 75)).toBe(75);
});

test("Owl 2.0 state: pets warm the heart, double-click pets, poking still escalates to the huff exit", () => {
  resetOwlStateForTest();
  owlMoodEnabled.set(true);
  owlQuips.set(true);
  const t0 = 1_000_000;
  const bond0 = owlBond();

  expect(petOwl("menu", t0)).toBe(true);
  expect(owlEmotion()).toBe("cozy");
  expect(owlHeart().warmth).toBeGreaterThan(OWL_HEART_REST.warmth);
  expect(owlBond()).toBe(bond0 + 1);
  expect(owlParticles().some((p) => p.glyph === "♥")).toBe(true);
  expect(owlBubble()?.passive).toBe(true); // a quip never takes the pointer
  expect(OWL_QUIPS.pet).toContain(owlBubble()!.title);

  // Two quick clicks are a gentle pet, not a poke.
  resetOwlStateForTest();
  const t1 = t0 + 10_000;
  clickOwl(t1);
  clickOwl(t1 + 200);
  expect(owlStreak()).toBe(2);
  expect(owlMood()).toBe("calm");
  expect(owlEmotion()).toBe("cozy");
  expect(owlParticles().some((p) => p.glyph === "♥")).toBe(true);

  // Frantic poking: annoyed at 8, angry at 12, fly-off at 16 — unchanged contract.
  resetOwlStateForTest();
  const t2 = t1 + 10_000;
  for (let i = 0; i < 7; i++) clickOwl(t2);
  expect(clickOwl(t2)).toBe(false);
  expect(owlMood()).toBe("annoyed");
  expect(owlEmotion()).toBe("annoyed");
  expect(owlBubble()?.title).toBe("Hoo… easy.");
  expect(owlBubble()?.passive).toBe(false);
  expect(petOwl("menu", t2)).toBe(false); // still grumpy: scowls instead
  for (let i = 0; i < 4; i++) clickOwl(t2);
  expect(owlMood()).toBe("angry");
  expect(owlEmotion()).toBe("angry");
  let out = false;
  for (let i = 0; i < 4; i++) out = clickOwl(t2) || out;
  expect(out).toBe(true);
  expect(owlHuffed()).toBe(true);
  expect(showOwlCompanion()).toBe(false);
  expect(owlMode()).toBe("leaving");
  expect(owlParticles()).toHaveLength(0);
  expect(owlHeart().warmth).toBeLessThan(0.11);
  stepOwl(t2 + 720);
  stepOwl(t2 + 720 + 700);
  expect(owlMode()).toBe("hidden");
  expect(coolDownOwl(t2 + 5000)).toBe(true);
  resetOwlStateForTest();
});

test("Owl 2.0 state: notices trigger pride and gasps, naps and dozing, and the toggle restores legacy behaviour", () => {
  resetOwlStateForTest();
  owlMoodEnabled.set(true);
  const t0 = 2_000_000;

  expect(owlReactToNotice("Copied 3 items", "ok", t0)).toBe("triumph");
  expect(owlEmotion()).toBe("proud");
  expect(owlParticles().some((p) => p.glyph === "✦")).toBe(true);
  // Bursts coalesce: a second notice 100 ms later classifies but does not re-react.
  const parts = owlParticles().length;
  expect(owlReactToNotice("Delete failed", "danger", t0 + 100)).toBe("error");
  expect(owlEmotion()).toBe("proud");
  expect(owlParticles()).toHaveLength(parts);
  expect(owlReactToNotice("Delete failed", "danger", t0 + 1000)).toBe("error");
  expect(owlEmotion()).toBe("startled");
  // The flash fades back to the resting emotion.
  stepOwl(t0 + 1000 + 5000);
  expect(owlEmotion()).not.toBe("startled");

  // Napping: sleepy, a click wakes it instead of a trick.
  resetOwlStateForTest();
  expect(napOwl(t0)).toBe(true);
  expect(owlNapping()).toBe(true);
  expect(owlEmotion()).toBe("sleepy");
  expect(owlReactToNotice("Refreshed", "ok", t0 + 2000)).toBe("success");
  expect(owlNapping()).toBe(true); // naps through small stuff
  clickOwl(t0 + 5000);
  expect(owlNapping()).toBe(false);
  expect(owlEmotion()).toBe("happy"); // woke with a stretch and a smile
  expect(wakeOwl(t0 + 5100)).toBe(false); // already awake: no-op
  resetOwlStateForTest();

  // Dozing off after long quiet; the pointer moving again wakes it.
  const now = Date.now();
  setOwlLastActivityForTest(now - 200_000);
  owlIdleTick(now);
  expect(owlEmotion()).toBe("sleepy");
  updateOwlPointer(-5000, -5000);
  expect(owlEmotion()).not.toBe("sleepy");

  // Emotions off: legacy 3-state owl, no reactions, no marks.
  resetOwlStateForTest();
  owlMoodEnabled.set(false);
  expect(owlReactToNotice("Copied 3 items", "ok", t0)).toBe(null);
  clickOwl(t0 + 50_000);
  expect(owlParticles()).toHaveLength(0);
  expect(owlEmotion()).toBe("calm");
  owlMoodEnabled.set(true);
  resetOwlStateForTest();
});

test("Owl 2.0 timers and spectrum clock: hidden owl arms nothing, hue only drifts while animating", () => {
  resetOwlStateForTest();
  startOwlIdleLoop();
  expect(owlTimersArmed().idle).toBe(true);
  showOwlCompanion.set(false);
  owlMode.set("hidden");
  owlIdleTick(Date.now());
  expect(owlTimersArmed().idle).toBe(false);
  setOwlCompanionEnabled(true);
  expect(owlTimersArmed().idle).toBe(true);
  resetOwlStateForTest();

  // Theme Ink never advances the hue clock.
  owlPlumage.set("theme");
  const t0 = 3_000_000;
  playOwlTrick("happy_dance", t0);
  stepOwl(t0 + 16);
  stepOwl(t0 + 32);
  expect(owlHue()).toBe(0);
  // Spectrum Shift advances only while frames run.
  resetOwlStateForTest();
  owlPlumage.set("rainbow");
  owlColorful.set(true);
  owlRainbowMode.set(true);
  playOwlTrick("happy_dance", t0);
  stepOwl(t0 + 16);
  stepOwl(t0 + 48);
  expect(owlHue()).toBeGreaterThan(0);
  owlRainbowMode.set(false);
  const frozen = owlHue();
  stepOwl(t0 + 80);
  expect(owlHue()).toBe(frozen);
  owlRainbowMode.set(true);
  owlPlumage.set("theme");
  resetOwlStateForTest();
});

test("Owl 2.0 settings persist through the snapshot and reject junk", () => {
  applySettingsObject({
    owlPlumage: "sakura",
    owlRainbowMode: false,
    owlMoodEnabled: false,
    owlColorful: false,
    owlQuips: false,
    owlBond: 7.8,
  });
  expect(owlPlumage()).toBe("sakura");
  expect(owlRainbowMode()).toBe(false);
  expect(owlMoodEnabled()).toBe(false);
  expect(owlColorful()).toBe(false);
  expect(owlQuips()).toBe(false);
  expect(owlBond()).toBe(7);
  const snap = buildSettingsSnapshot() as Record<string, unknown>;
  expect(snap.owlPlumage).toBe("sakura");
  expect(snap.owlBond).toBe(7);
  expect(snap.owlMoodEnabled).toBe(false);
  applySettingsObject({ owlPlumage: "neon", owlBond: "lots" });
  expect(owlPlumage()).toBe("sakura");
  expect(owlBond()).toBe(7);
  applySettingsObject({
    owlPlumage: "theme",
    owlRainbowMode: true,
    owlMoodEnabled: true,
    owlColorful: true,
    owlQuips: true,
    owlBond: 0,
  });
});

test("Owl 2.0 UI: right-click menu pets the owl; Settings studio previews, swatches and toggles", async () => {
  // The app runs in its own bundle: observe it through the screen, not imported signals.
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  const feeling = () => String(app.accessibility("id:owl-companion")?.value ?? "");
  expect(app.shows("id:owl-companion")).toBe(true);

  // Right-click the owl: its own menu.
  await app.rightClick("id:owl-companion");
  const menuTexts = app.texts();
  expect(menuTexts).toContain("Pet the owl");
  expect(menuTexts).toContain("Play a trick");
  expect(menuTexts).toContain("Change plumage");
  expect(menuTexts).toContain("Fly to a random perch");
  expect(menuTexts).toContain("Take a nap");
  expect(menuTexts).toContain("Owl settings…");
  expect(menuTexts).toContain("Hide the owl");
  await app.press("Pet the owl");
  expect(feeling()).toContain("Cozy");
  expect(OWL_QUIPS.pet.some((line) => app.texts().includes(line))).toBe(true);
  expect(app.texts()).not.toContain("Change plumage"); // menu closed

  // Nap from the menu, then a click wakes it.
  await app.rightClick("id:owl-companion");
  await app.press("Take a nap");
  expect(feeling()).toContain("Sleepy");
  await app.press("id:owl-companion");
  expect(feeling()).not.toContain("Sleepy");

  // Settings → Appearance: the Owl studio.
  await app.press("Settings");
  const texts = app.texts();
  expect(texts).toContain("OWL STUDIO");
  expect(texts).toContain("Rich emotions & idle life");
  expect(texts).toContain("Colorful plumage");
  expect(texts).toContain("Spectrum shift shimmer");
  expect(texts).toContain("Little quips");
  expect(texts).toContain("Bubble notifications"); // legacy rows stay
  expect(texts).toContain("Fly to target perch");
  expect(texts).toContain("Aurora");
  expect(texts).toContain("Spectrum Shift");
  expect(texts).toContain("Pet the owl");
  expect(app.shows("id:owl-studio-preview")).toBe(true);
  expect(texts.some((s) => s.startsWith("Bond: "))).toBe(true);
  expect(String(app.accessibility("id:owl-plumage-picker")?.value)).toContain("theme");

  await app.press("id:owl-plumage-aurora");
  expect(String(app.accessibility("id:owl-plumage-picker")?.value)).toContain("aurora");
  expect(String(app.accessibility("id:owl-plumage-aurora")?.value)).toContain("selected");
  await app.press("id:owl-pet-button");
  expect(feeling()).toContain("Cozy");
  await app.press("id:owl-trick-button");
  await app.press("id:owl-plumage-theme");
  expect(String(app.accessibility("id:owl-plumage-picker")?.value)).toContain("theme");
  app.dispose();
});

test("Owl 2.0 UI: floating marks rise beside the owl and fade out completely (manual clock)", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows", clock: {} });
  await app.clock!.runFor(2500);
  expect(app.count("text:♥")).toBe(0);
  await app.rightClick("id:owl-companion");
  await app.press("Pet the owl");
  await app.clock!.runFor(420);
  expect(app.count("text:♥")).toBe(2);
  expect(app.shows("id:owl-fx-layer")).toBe(true);
  // Marks are short-lived: nothing lingers, nothing keeps animating.
  await app.clock!.runFor(2000);
  expect(app.count("text:♥")).toBe(0);
  app.dispose();
});
