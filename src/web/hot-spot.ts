import { DARK_RAMP, heatColour, LIGHT_RAMP } from "./heat.ts";

/**
 * infrared's mark: nine points from the dot-matrix background, one of them warming up, coloured
 * with a thermal camera's ramp. The hot spot drifts slowly across the grid. Plain data, so the
 * dashboard (components/Brand.tsx) and the website draw the same mark.
 */

/** Where the hot spot sits at each keyframe, on the mark's 32-unit grid. The last repeats the first. */
const SPOTS: readonly (readonly [number, number])[] = [
  [20, 12],
  [21, 21],
  [11, 21],
  [10, 11],
  [20, 12],
];
const GRID = [6, 16, 26] as const;
const SPREAD = 6.2;

/** One cycle of the drift. */
export const HOT_SPOT_DURATION = "9s";
/** SMIL keyTimes and keySplines for each point's animation. */
export const HOT_SPOT_TIMES = SPOTS.map((_, index) => (index / (SPOTS.length - 1)).toFixed(2)).join(
  ";",
);
export const HOT_SPOT_SPLINES = SPOTS.slice(1)
  .map(() => ".45 0 .55 1")
  .join(";");

export interface HotSpotPoint {
  x: number;
  y: number;
  /** The point's colour at each keyframe, on the dark and light grounds. */
  fills: string[];
  lightFills: string[];
  /** The point's radius at each keyframe. */
  radii: string[];
}

export const HOT_SPOT_POINTS: readonly HotSpotPoint[] = GRID.flatMap((y) =>
  GRID.map((x) => {
    const heat = SPOTS.map(([sx, sy]) =>
      Math.exp(-((x - sx) ** 2 + (y - sy) ** 2) / (2 * SPREAD * SPREAD)),
    );
    return {
      x,
      y,
      fills: heat.map((value) => heatColour(value, DARK_RAMP)),
      lightFills: heat.map((value) => heatColour(value, LIGHT_RAMP)),
      radii: heat.map((value) => (2.6 + value * 1.5).toFixed(2)),
    };
  }),
);
