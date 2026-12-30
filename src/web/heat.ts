/** A thermal camera's colour ramp, used by infrared's mark. */

type Ramp = readonly (readonly [number, string])[];

/** Cold to hot, on the dark ground. */
export const DARK_RAMP: Ramp = [
  [0, "#16202b"],
  [0.22, "#341360"],
  [0.42, "#86279b"],
  [0.6, "#e0379a"],
  [0.76, "#ff6b3d"],
  [0.9, "#ffc94a"],
  [1, "#fff4d6"],
];

/** Cold to hot, on the light ground: frost-pale when cold, so only the hot spot stands out. */
export const LIGHT_RAMP: Ramp = [
  [0, "#d3dbe4"],
  [0.22, "#c9b8e6"],
  [0.42, "#b65bc9"],
  [0.6, "#e0379a"],
  [0.76, "#f2542d"],
  [0.9, "#f28a12"],
  [1, "#e87400"],
];

function channels(hex: string): [number, number, number] {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

/** The ramp's colour at `t`, from 0 (cold) to 1 (hot). */
export function heatColour(t: number, ramp: Ramp = DARK_RAMP): string {
  const clamped = Math.max(0, Math.min(1, t));
  for (let index = 1; index < ramp.length; index += 1) {
    const upper = ramp[index];
    const lower = ramp[index - 1];
    if (upper === undefined || lower === undefined || clamped > upper[0]) continue;
    const k = (clamped - lower[0]) / (upper[0] - lower[0]);
    const from = channels(lower[1]);
    const to = channels(upper[1]);
    const mixed = from.map((value, channel) =>
      Math.round(value + ((to[channel] ?? 0) - value) * k),
    );
    return `rgb(${mixed.join(",")})`;
  }
  return ramp[ramp.length - 1]?.[1] ?? "#fff4d6";
}
