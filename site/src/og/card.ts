// Each page's Open Graph image (1200 × 630), drawn when the site is built: the mark and wordmark,
// the page's section and title, and the path a change takes, from commit to live address, as the
// map draws it. satori lays it out with the site's own font and draws the text as paths, so sharp
// turns it into a PNG the same way on every machine.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import satori from "satori";
import sharp from "sharp";
import { HOT_SPOT_POINTS } from "../../../src/web/hot-spot.ts";
import { LOGOS } from "../../../src/web/topology/logos.ts";
import { WIDTH_HEIGHT } from "../data/pages.ts";

const [WIDTH, HEIGHT] = WIDTH_HEIGHT;

const require = createRequire(import.meta.url);
const font = (path: string) => readFileSync(require.resolve(path));
export const FONTS = [
  { name: "Geist", data: font("@fontsource/geist/files/geist-latin-400-normal.woff"), weight: 400 },
  { name: "Geist", data: font("@fontsource/geist/files/geist-latin-500-normal.woff"), weight: 500 },
  { name: "Geist", data: font("@fontsource/geist/files/geist-latin-600-normal.woff"), weight: 600 },
  {
    name: "Geist Mono",
    data: font("@fontsource/geist-mono/files/geist-mono-latin-500-normal.woff"),
    weight: 500,
  },
] as const;

// The dark theme's colours (styles/tokens.css).
const SURFACE_0 = "#04070a";
const SURFACE_1 = "#0a0f14";
const BORDER = "#22303d";
const TEXT = "#e7edf3";
const MUTED = "#8794a3";
const FLOW = "#7af4ff";
const OK = "#3ddc97";
const HEAT = ["#86279b", "#e0379a", "#ff6b3d", "#ffc94a"] as const;
const HEAT_GRADIENT = `linear-gradient(90deg, ${HEAT.join(", ")})`;

/** A satori element: the same shape as a React element, without React. */
export interface Node {
  type: string;
  props: Record<string, unknown> & { children?: Child | Child[] };
}
export type Child = Node | string;

export function h(type: string, props: Record<string, unknown>, ...children: Child[]): Node {
  return { type, props: children.length === 0 ? props : { ...props, children } };
}

export function div(style: Record<string, unknown>, ...children: Child[]): Node {
  return h("div", { style: { display: "flex", ...style } }, ...children);
}

/** The mark, as the header draws it at rest (src/web/hot-spot.ts). */
function mark(size: number): Node {
  return h(
    "svg",
    { width: size, height: size, viewBox: "0 0 32 32" },
    ...HOT_SPOT_POINTS.map((point) =>
      h("circle", { cx: point.x, cy: point.y, r: point.radii[0], fill: point.fills[0] }),
    ),
  );
}

type Stage = "github" | "actions" | "cloudflare" | "workers" | "globe";
export const GLOBE =
  "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm6.9 6h-2.95a15.7 15.7 0 0 0-1.38-3.56A8.03 8.03 0 0 1 18.9 8ZM12 4.04c.83 1.2 1.48 2.53 1.91 3.96h-3.82c.43-1.43 1.08-2.76 1.91-3.96ZM4.26 14a8.2 8.2 0 0 1 0-4h3.38a16.5 16.5 0 0 0 0 4H4.26Zm.84 2h2.95c.32 1.25.78 2.45 1.38 3.56A7.99 7.99 0 0 1 5.1 16Zm2.95-8H5.1a7.99 7.99 0 0 1 4.33-3.56A15.7 15.7 0 0 0 8.05 8ZM12 19.96A14.1 14.1 0 0 1 10.09 16h3.82A14.1 14.1 0 0 1 12 19.96ZM14.34 14H9.66a14.7 14.7 0 0 1 0-4h4.68a14.7 14.7 0 0 1 0 4Zm.25 5.56c.6-1.11 1.06-2.31 1.38-3.56h2.95a8.03 8.03 0 0 1-4.33 3.56ZM16.36 14a16.5 16.5 0 0 0 0-4h3.38a8.2 8.2 0 0 1 0 4h-3.38Z";

/** `colour` laid over `ground` at `amount`, as CSS's color-mix does, for satori, which has no color-mix. */
export function mix(colour: string, amount: number, ground = SURFACE_1): string {
  const rgb = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  const [a, b] = [rgb(colour), rgb(ground)];
  const channels = a.map((value, index) =>
    Math.round(value * amount + (b[index] ?? 0) * (1 - amount)),
  );
  return `rgb(${channels.join(", ")})`;
}

/** A platform's mark on its tinted tile, as the map draws it. */
function tile(stage: Stage, size: number): Node {
  const [path, colour] =
    stage === "globe"
      ? [GLOBE, MUTED]
      : [LOGOS[stage].path, stage === "github" ? TEXT : LOGOS[stage].color];
  return div(
    {
      width: size,
      height: size,
      flexShrink: 0,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: size * 0.27,
      background: mix(colour, 0.14),
      border: `1.5px solid ${mix(colour, 0.32)}`,
    },
    h(
      "svg",
      { width: size * 0.48, height: size * 0.48, viewBox: "0 0 24 24" },
      h("path", { d: path, fill: colour }),
    ),
  );
}

const STAGES: readonly Stage[] = ["github", "actions", "cloudflare", "workers", "globe"];

/** The path along the foot of the card: five tiles on a line, the light partway along it. */
function strip(): Node {
  const size = 44;
  const pieces: Node[] = [];
  STAGES.forEach((stage, index) => {
    pieces.push(tile(stage, size));
    if (index < STAGES.length - 1) {
      const lit = index === 2;
      pieces.push(
        div(
          { flexGrow: 1, height: 2, margin: "0 10px", background: "rgba(255,255,255,0.12)" },
          ...(lit
            ? [
                div({
                  width: "70%",
                  height: 2,
                  background: `linear-gradient(90deg, transparent, ${FLOW})`,
                  boxShadow: `0 0 10px ${FLOW}`,
                }),
              ]
            : []),
        ),
      );
    }
  });
  return div({ alignItems: "center", width: 520 }, ...pieces);
}

/** One node on the home page's map: its kind, its name and its status line. */
function mapNode(stage: Stage, kind: string, name: string, status: string): Node {
  return div(
    {
      flexDirection: "column",
      width: 214,
      padding: "16px 16px",
      border: `1.5px solid ${BORDER}`,
      borderRadius: 14,
      background: SURFACE_1,
      gap: 12,
    },
    div(
      { alignItems: "center", gap: 12 },
      tile(stage, 38),
      div(
        { flexDirection: "column", gap: 3 },
        div(
          { fontFamily: "Geist Mono", fontSize: 13, letterSpacing: 1.2, color: MUTED },
          kind.toUpperCase(),
        ),
        div({ fontSize: 20, fontWeight: 600, color: TEXT }, name),
      ),
    ),
    div(
      { alignItems: "center", gap: 8, paddingTop: 10, borderTop: `1px solid ${BORDER}` },
      div({ width: 8, height: 8, borderRadius: 4, background: OK }),
      div({ fontSize: 16, color: OK }, status),
    ),
  );
}

function homeMap(): Node {
  const wire = div({
    flexGrow: 1,
    height: 2,
    minWidth: 16,
    background: `linear-gradient(90deg, rgba(255,255,255,0.12), ${FLOW}, rgba(255,255,255,0.12))`,
  });
  return div(
    { position: "relative", alignItems: "center", width: "100%" },
    mapNode("github", "Repository", "inkwell", "CI passing"),
    wire,
    mapNode("cloudflare", "Deploy", "Deploy main", "Deployed 31 min ago"),
    wire,
    mapNode("workers", "Runtime", "inkwell", "Version ac099fd"),
    wire,
    mapNode("globe", "Endpoint", "example.com", "200 · 98 ms"),
  );
}

export interface Card {
  /** The page's section, such as "Docs" or "Compare". */
  kicker: string;
  title: string;
  description?: string;
  /** The site's address, along the foot. */
  site: string;
  /** The home page's card: the map in place of the description. */
  home?: boolean;
}

/** Cut text to about `max` characters at a word, for a description that must fit two lines. */
function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, text.lastIndexOf(" ", max - 1)).replace(/[,:;]$/, "")}…`;
}

export function cardTree(card: Card): Node {
  const titleSize = card.title.length > 60 ? 54 : card.title.length > 36 ? 62 : 72;
  return div(
    {
      position: "relative",
      flexDirection: "column",
      boxSizing: "border-box",
      width: WIDTH,
      height: HEIGHT,
      padding: "64px 72px 56px",
      fontFamily: "Geist",
      color: TEXT,
      background: SURFACE_0,
      overflow: "hidden",
    },
    // A warm glow in the corner, and the dot grid of the map's canvas. Absolute layers paint over
    // the flow, so the content below is positioned too, to sit on top of them.
    div({
      position: "absolute",
      top: -260,
      right: -200,
      width: 760,
      height: 760,
      borderRadius: 380,
      background: `radial-gradient(circle, rgba(224,55,154,0.20), rgba(134,39,155,0.08) 45%, transparent 70%)`,
    }),
    div({
      position: "absolute",
      top: 0,
      left: 0,
      width: WIDTH,
      height: HEIGHT,
      backgroundImage: "radial-gradient(circle, rgba(122,244,255,0.09) 1.2px, transparent 1.6px)",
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
      { position: "relative", alignItems: "center", gap: 16 },
      mark(46),
      div({ fontSize: 40, fontWeight: 600, letterSpacing: -1.2 }, "infrared"),
    ),
    div(
      {
        position: "relative",
        flexDirection: "column",
        marginTop: card.home === true ? 40 : 56,
        gap: 18,
      },
      div(
        { fontFamily: "Geist Mono", fontSize: 22, letterSpacing: 2.4, color: FLOW },
        card.kicker.toUpperCase(),
      ),
      div(
        {
          fontSize: titleSize,
          fontWeight: 600,
          letterSpacing: -titleSize * 0.035,
          lineHeight: 1.08,
          maxWidth: 1040,
        },
        card.title,
      ),
      ...(card.description === undefined || card.home === true
        ? []
        : [
            div(
              { fontSize: 26, lineHeight: 1.45, color: MUTED, maxWidth: 1000 },
              clip(card.description, 150),
            ),
          ]),
    ),
    div({ flexGrow: 1 }),
    card.home === true
      ? homeMap()
      : div(
          { position: "relative", alignItems: "center", justifyContent: "space-between" },
          strip(),
          div({ fontFamily: "Geist Mono", fontSize: 20, color: MUTED }, card.site),
        ),
  );
}

/** The card as a PNG. */
export async function renderCard(card: Card): Promise<Buffer> {
  const svg = await satori(cardTree(card) as never, {
    width: WIDTH,
    height: HEIGHT,
    fonts: FONTS.map((entry) => ({ ...entry, style: "normal" as const })),
  });
  return sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toBuffer();
}
