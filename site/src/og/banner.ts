// The README's banner (1280 × 460), in the light and dark themes: the mark and wordmark, the brand
// line, the headline and the path a change takes from commit to live, as the Open Graph card draws
// it (card.ts). It's an SVG, so GitHub shows it sharp at any size; satori draws the text as paths,
// since an SVG shown as an image can't load fonts. A light travels along the wires from commit to
// live, drawn in CSS so it stops for readers who ask for reduced motion.
import satori from "satori";
import { HOT_SPOT_POINTS } from "../../../src/web/hot-spot.ts";
import { LOGOS } from "../../../src/web/topology/logos.ts";
import { div, FONTS, GLOBE, h, mix, type Node } from "./card.ts";

export const BANNER_WIDTH = 1280;
export const BANNER_HEIGHT = 460;

export type BannerTheme = "dark" | "light";

// Each theme's colours (styles/tokens.css).
const PALETTES = {
  dark: {
    surface0: "#04070a",
    surface1: "#0a0f14",
    border: "#22303d",
    text: "#e7edf3",
    muted: "#8794a3",
    flow: "#7af4ff",
    flowText: "#7af4ff",
    ok: "#3ddc97",
    wire: "rgba(255,255,255,0.12)",
    dots: "rgba(122,244,255,0.09)",
    glow: ["rgba(224,55,154,0.20)", "rgba(134,39,155,0.08)"],
    tint: [0.14, 0.32],
    shadow: "none",
  },
  light: {
    surface0: "#f3f6f9",
    surface1: "#ffffff",
    border: "#c5d0db",
    text: "#0d1724",
    muted: "#566273",
    flow: "#0a63b8",
    flowText: "#0868b0",
    ok: "#0a7448",
    wire: "rgba(13,23,36,0.12)",
    dots: "rgba(10,99,184,0.10)",
    glow: ["rgba(224,55,154,0.12)", "rgba(134,39,155,0.05)"],
    tint: [0.1, 0.28],
    shadow: "0 1px 2px rgba(13,23,36,0.06)",
  },
} as const;

type Palette = (typeof PALETTES)[BannerTheme];

const HEAT_GRADIENT = "linear-gradient(90deg, #86279b, #e0379a, #ff6b3d, #ffc94a)";

/** Drawn on each wire so the wires can be found in satori's output, then replaced. */
const WIRE_MARKER = "#010203";

type Stage = "github" | "cloudflare" | "workers" | "globe";

/** A platform's mark on its tinted tile, as the map draws it. */
function tile(palette: Palette, stage: Stage, size: number): Node {
  const [path, colour] =
    stage === "globe"
      ? [GLOBE, palette.muted]
      : [LOGOS[stage].path, stage === "github" ? palette.text : LOGOS[stage].color];
  return div(
    {
      width: size,
      height: size,
      flexShrink: 0,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: size * 0.27,
      background: mix(colour, palette.tint[0], palette.surface1),
      border: `1.5px solid ${mix(colour, palette.tint[1], palette.surface1)}`,
    },
    h(
      "svg",
      { width: size * 0.48, height: size * 0.48, viewBox: "0 0 24 24" },
      h("path", { d: path, fill: colour }),
    ),
  );
}

/** One node on the map: its kind, its name and its status line. */
function mapNode(palette: Palette, stage: Stage, kind: string, name: string, status: string) {
  return div(
    {
      flexDirection: "column",
      width: 206,
      padding: 16,
      border: `1.5px solid ${palette.border}`,
      borderRadius: 14,
      background: palette.surface1,
      boxShadow: palette.shadow,
      gap: 12,
    },
    div(
      { alignItems: "center", gap: 12 },
      tile(palette, stage, 38),
      div(
        { flexDirection: "column", gap: 3 },
        div(
          { fontFamily: "Geist Mono", fontSize: 12, letterSpacing: 1.2, color: palette.muted },
          kind.toUpperCase(),
        ),
        div({ fontSize: 19, fontWeight: 600, color: palette.text }, name),
      ),
    ),
    div(
      { alignItems: "center", gap: 8, paddingTop: 10, borderTop: `1px solid ${palette.border}` },
      div({ width: 8, height: 8, borderRadius: 4, background: palette.ok }),
      div({ fontSize: 15, color: palette.ok }, status),
    ),
  );
}

function bannerTree(theme: BannerTheme): Node {
  const palette = PALETTES[theme];
  const wire = () => div({ flexGrow: 1, height: 2, minWidth: 16, background: WIRE_MARKER });
  return div(
    {
      position: "relative",
      flexDirection: "column",
      boxSizing: "border-box",
      width: BANNER_WIDTH,
      height: BANNER_HEIGHT,
      padding: "52px 64px",
      fontFamily: "Geist",
      color: palette.text,
      background: palette.surface0,
      overflow: "hidden",
    },
    // A warm glow in the corner, the dot grid of the map's canvas and the heat along the top.
    div({
      position: "absolute",
      top: -300,
      right: -180,
      width: 720,
      height: 720,
      borderRadius: 360,
      background: `radial-gradient(circle, ${palette.glow[0]}, ${palette.glow[1]} 45%, transparent 70%)`,
    }),
    div({
      position: "absolute",
      top: 0,
      left: 0,
      width: BANNER_WIDTH,
      height: BANNER_HEIGHT,
      backgroundImage: `radial-gradient(circle, ${palette.dots} 1.2px, transparent 1.6px)`,
      backgroundSize: "28px 28px",
    }),
    div({
      position: "absolute",
      left: 0,
      right: 0,
      top: 0,
      height: 4,
      backgroundImage: HEAT_GRADIENT,
    }),
    div(
      { position: "relative", alignItems: "center", justifyContent: "space-between" },
      div(
        { alignItems: "center", gap: 14 },
        h(
          "svg",
          { width: 40, height: 40, viewBox: "0 0 32 32" },
          ...HOT_SPOT_POINTS.map((point) =>
            h("circle", {
              cx: point.x,
              cy: point.y,
              r: point.radii[0],
              fill: (theme === "light" ? point.lightFills : point.fills)[0],
            }),
          ),
        ),
        div({ fontSize: 34, fontWeight: 600, letterSpacing: -1 }, "infrared"),
      ),
      div(
        { fontFamily: "Geist Mono", fontSize: 15, letterSpacing: 2, color: palette.flowText },
        "GROUND CONTROL FOR YOUR STACK",
      ),
    ),
    div(
      {
        position: "relative",
        marginTop: 34,
        fontSize: 50,
        fontWeight: 600,
        letterSpacing: -1.75,
        lineHeight: 1.08,
      },
      "Monitoring for your stack, on one live map",
    ),
    div(
      {
        position: "relative",
        marginTop: 14,
        fontSize: 21,
        lineHeight: 1.4,
        color: palette.muted,
        maxWidth: 900,
      },
      "Open source, in your own Cloudflare account: from commit to live, with your sites checked every minute.",
    ),
    div({ flexGrow: 1 }),
    div(
      { position: "relative", alignItems: "center", width: "100%" },
      mapNode(palette, "github", "Repository", "inkwell", "CI passing"),
      wire(),
      mapNode(palette, "cloudflare", "Deploy", "Deploy main", "Deployed 31 min ago"),
      wire(),
      mapNode(palette, "workers", "Runtime", "inkwell", "Version ac099fd"),
      wire(),
      mapNode(palette, "globe", "Endpoint", "example.com", "200 · 98 ms"),
    ),
  );
}

/** Seconds the light takes along one wire, and between one run from commit to live and the next. */
const LEG = 0.9;
const CYCLE = 4.2;
/** The light's length, in pixels. */
const LIGHT = 44;

/** The light on each wire, one after another, and the CSS that moves it. */
function lights(
  palette: Palette,
  wires: readonly { x: number; y: number; width: number }[],
): string {
  const travel = (wires[0]?.width ?? 0) + LIGHT;
  const arrive = ((LEG / CYCLE) * 100).toFixed(1);
  const clips = wires
    .map(
      ({ x, y, width }, index) =>
        `<clipPath id="wire${String(index)}"><rect x="${String(x)}" y="${String(y - 6)}" width="${String(width)}" height="14"/></clipPath>`,
    )
    .join("");
  const runs = wires
    .map(
      ({ x, y }, index) =>
        `<g clip-path="url(#wire${String(index)})"><g class="light" style="animation-delay:${(index * LEG).toFixed(1)}s">` +
        `<rect x="${String(x - LIGHT)}" y="${String(y - 4)}" width="${String(LIGHT)}" height="10" fill="url(#light)" opacity="0.35" filter="url(#soft)"/>` +
        `<rect x="${String(x - LIGHT)}" y="${String(y)}" width="${String(LIGHT)}" height="2" fill="url(#light)"/></g></g>`,
    )
    .join("");
  return (
    `<defs><linearGradient id="light" x1="0" x2="1" y1="0" y2="0">` +
    `<stop offset="0" stop-color="${palette.flow}" stop-opacity="0"/><stop offset="0.75" stop-color="${palette.flow}"/>` +
    `<stop offset="1" stop-color="${palette.flow}" stop-opacity="0"/></linearGradient>` +
    `<filter id="soft" x="-20%" y="-100%" width="140%" height="300%"><feGaussianBlur stdDeviation="2.5"/></filter>${clips}</defs>` +
    `<style>.light{animation:travel ${String(CYCLE)}s linear infinite}` +
    `@keyframes travel{0%{transform:translateX(0)}${arrive}%,100%{transform:translateX(${String(travel)}px)}}` +
    // Still, the light rests partway along each wire.
    `@media (prefers-reduced-motion:reduce){.light{animation:none;transform:translateX(${String(Math.round(travel * 0.6))}px)}}</style>` +
    runs
  );
}

/** The banner for one theme, as an SVG document. */
export async function renderBanner(theme: BannerTheme): Promise<string> {
  const palette = PALETTES[theme];
  const svg = await satori(bannerTree(theme) as never, {
    width: BANNER_WIDTH,
    height: BANNER_HEIGHT,
    fonts: FONTS.map((entry) => ({ ...entry, style: "normal" as const })),
  });
  const wires: { x: number; y: number; width: number }[] = [];
  const drawn = svg.replace(
    new RegExp(
      `<rect x="([\\d.]+)" y="([\\d.]+)" width="([\\d.]+)" height="2" fill="${WIRE_MARKER}"([^/]*)/>`,
      "g",
    ),
    (_whole, x: string, y: string, width: string, rest: string) => {
      wires.push({ x: Number(x), y: Number(y), width: Number(width) });
      return `<rect x="${x}" y="${y}" width="${width}" height="2" fill="${palette.wire}"${rest}/>`;
    },
  );
  if (wires.length !== 3)
    throw new Error(`Expected 3 wires in the banner, found ${String(wires.length)}.`);
  return `${drawn.replace(/<\/svg>$/, `${lights(palette, wires)}</svg>`)}\n`;
}
