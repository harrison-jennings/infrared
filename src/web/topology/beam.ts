/**
 * The light that travels along the canvas's connections. One clock drives every connection, so they
 * move as a single wave: each column lights together, left to right, then the wave repeats. Into a
 * failing node the light stops at a break in the line and flares out; into a suspect node it
 * stutters. Along the lines a change is travelling, the light keeps its own quicker wave while the
 * deploy runs, still column by column so it follows the change along its path. It suggests flow and
 * never measures traffic.
 */
export type BeamMode = "ok" | "suspect" | "fail" | "run";

export interface Beam {
  gradient: SVGLinearGradientElement;
  halo: SVGPathElement;
  core: SVGPathElement;
  flash: SVGCircleElement | null;
  fromX: number;
  toX: number;
  column: number;
  mode: BeamMode;
}

const CYCLE_S = 6;
const STEP_S = 1.15;
const DURATION_S = 1.4;
const LENGTH = 140;
/** How often the quicker wave repeats along the lines a change is travelling, at least… */
const RUN_CYCLE_S = 1.8;
/**
 * …with each column lighting this long after the one before. Each light crosses its line as the
 * wave's does, over DURATION_S with the same easing, so only the order and the pace differ.
 */
const RUN_STEP_S = 0.6;
/** The quiet moment before the quicker wave starts again. */
const RUN_GAP_S = 0.4;
/** How far along a failing connection the light gets before the break. */
export const BREAK_AT = 0.78;

const beams = new Set<Beam>();
let frame = 0;

function ease(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

function hide(beam: Beam) {
  beam.halo.style.opacity = "0";
  beam.core.style.opacity = "0";
  if (beam.flash) beam.flash.style.opacity = "0";
}

/** The quicker wave's length: long enough for the furthest running column to finish, together. */
function runCycle(): number {
  let last = 0;
  for (const beam of beams) if (beam.mode === "run") last = Math.max(last, beam.column);
  return Math.max(RUN_CYCLE_S, last * RUN_STEP_S + DURATION_S + RUN_GAP_S);
}

function draw(now: number) {
  const seconds = now / 1000;
  const local = seconds % CYCLE_S;
  const runLocal = seconds % runCycle();
  for (const beam of beams) {
    const progress =
      beam.mode === "run"
        ? (runLocal - beam.column * RUN_STEP_S) / DURATION_S
        : (local - beam.column * STEP_S) / DURATION_S;
    if (progress < 0 || progress > 1) {
      hide(beam);
      continue;
    }
    let position = ease(progress);
    let opacity = Math.min(1, progress / 0.12, (1 - progress) / 0.12);
    if (beam.mode === "fail") {
      position = Math.min(position, BREAK_AT);
      opacity =
        progress < 0.55 ? Math.min(1, progress / 0.12) : Math.max(0, 1 - (progress - 0.55) / 0.35);
      const flare =
        progress > 0.5 ? Math.max(0, Math.sin(Math.min(1, (progress - 0.5) / 0.45) * Math.PI)) : 0;
      if (beam.flash) beam.flash.style.opacity = (flare * 0.35).toFixed(3);
    }
    if (beam.mode === "suspect") opacity *= Math.sin(seconds * 21) > 0 ? 1 : 0.35;
    const head = beam.fromX - 10 + (beam.toX - beam.fromX + 20) * position;
    beam.gradient.setAttribute("x1", String(head - LENGTH));
    beam.gradient.setAttribute("x2", String(head + 8));
    beam.halo.style.opacity = (opacity * 0.32).toFixed(3);
    beam.core.style.opacity = opacity.toFixed(3);
  }
  frame = beams.size > 0 ? requestAnimationFrame(draw) : 0;
}

/** Starts animating a connection; the returned function stops it. */
export function registerBeam(beam: Beam): () => void {
  beams.add(beam);
  if (frame === 0) frame = requestAnimationFrame(draw);
  return () => {
    beams.delete(beam);
    hide(beam);
    if (beams.size === 0 && frame !== 0) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  };
}
