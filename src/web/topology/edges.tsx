import type { Edge, EdgeProps } from "@xyflow/react";
import { useEffect, useMemo, useRef } from "react";
import { BREAK_AT, registerBeam } from "./beam";
import { curve, type WireMode } from "./describe";

export interface WireData extends Record<string, unknown> {
  mode: WireMode;
  /** The column the line starts from, which sets its place in the synchronised wave. */
  column: number;
  animate: boolean;
  /** Faded back because a filter doesn't match one of its ends. */
  dim?: boolean;
  /** The line's relationship, named above the node it leads to, where a node's lines differ. */
  label?: { text: string; x: number; y: number };
}

export type WireEdge = Edge<WireData, "wire">;

/** Where the break mark sits on a failing line: just past where the light stops. */
const BREAK_MARK_AT = BREAK_AT + 0.05;

const COMET: [offset: number, colour: string, opacity: number][] = [
  [0, "var(--wire-start)", 0],
  [0.6, "var(--wire-start)", 0.8],
  [0.94, "var(--wire-end)", 1],
  [1, "var(--wire-end)", 0],
];

/** Broken pulses, for a line into something suspect. */
const STUTTER: [offset: number, colour: string, opacity: number][] = [
  [0, "var(--wire-start)", 0],
  [0.16, "var(--wire-start)", 0.9],
  [0.24, "var(--wire-start)", 0],
  [0.42, "var(--wire-start)", 0],
  [0.5, "var(--wire-start)", 0.9],
  [0.58, "var(--wire-start)", 0],
  [0.74, "var(--wire-end)", 0],
  [0.84, "var(--wire-end)", 1],
  [0.93, "var(--wire-end)", 0],
  [1, "var(--wire-end)", 0],
];

export function Wire({ id, sourceX, sourceY, targetX, targetY, data }: EdgeProps<WireEdge>) {
  const mode = data?.mode ?? "ok";
  const column = data?.column ?? 0;
  const animate = (data?.animate ?? false) && mode !== "dim";
  const geometry = useMemo(
    () => curve(sourceX, sourceY, targetX, targetY),
    [sourceX, sourceY, targetX, targetY],
  );
  const gradientId = `wire-${id.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
  const gradient = useRef<SVGLinearGradientElement>(null);
  const halo = useRef<SVGPathElement>(null);
  const core = useRef<SVGPathElement>(null);
  const flash = useRef<SVGCircleElement>(null);

  useEffect(() => {
    if (!animate) return;
    if (gradient.current === null || halo.current === null || core.current === null) return;
    return registerBeam({
      gradient: gradient.current,
      halo: halo.current,
      core: core.current,
      flash: flash.current,
      fromX: sourceX,
      toX: targetX,
      column,
      mode,
    });
  }, [animate, mode, column, sourceX, targetX]);

  const breakPoint = mode === "fail" ? geometry.pointAt(BREAK_MARK_AT) : null;
  const solid = geometry.length * BREAK_AT;
  const gap = geometry.length * 0.1;

  return (
    <g className="wire" data-mode={mode} data-dim={data?.dim === true ? "true" : undefined}>
      <defs>
        <linearGradient
          ref={gradient}
          id={gradientId}
          gradientUnits="userSpaceOnUse"
          x1="0"
          x2="0"
          y1="0"
          y2="0"
        >
          {(mode === "suspect" ? STUTTER : COMET).map(([offset, colour, opacity]) => (
            <stop
              key={offset}
              offset={offset}
              style={{ stopColor: colour, stopOpacity: opacity }}
            />
          ))}
        </linearGradient>
      </defs>
      {mode === "fail" ? null : <path className="wire-base" d={geometry.d} />}
      <path
        className="wire-tint"
        d={geometry.d}
        strokeDasharray={
          mode === "fail"
            ? `${solid.toFixed(1)} ${gap.toFixed(1)} ${geometry.length.toFixed(1)}`
            : mode === "suspect"
              ? "6 4 2 6"
              : mode === "dim"
                ? "4 6"
                : undefined
        }
      />
      {animate ? (
        <>
          <path ref={halo} className="wire-halo" d={geometry.d} stroke={`url(#${gradientId})`} />
          <path ref={core} className="wire-core" d={geometry.d} stroke={`url(#${gradientId})`} />
        </>
      ) : null}
      {data?.label === undefined ? null : (
        <text className="wire-label" x={data.label.x} y={data.label.y}>
          {data.label.text.toUpperCase()}
        </text>
      )}
      {breakPoint === null ? null : (
        <g
          className="wire-break"
          transform={`translate(${breakPoint.x.toFixed(1)} ${breakPoint.y.toFixed(1)})`}
        >
          {animate ? <circle ref={flash} className="wire-break-flash" r="13" /> : null}
          <circle className="wire-break-ring" r="7.5" />
          <path d="M-3 -3L3 3M3 -3L-3 3" />
        </g>
      )}
    </g>
  );
}
