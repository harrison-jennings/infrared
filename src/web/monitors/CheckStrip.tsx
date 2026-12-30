import { type PointerEvent, useState } from "react";
import type { StatsBucket } from "../../shared/api";
import { Tooltip, type TooltipAnchor } from "../components/Tooltip";
import { sliceTone } from "./format";
import { SliceTip } from "./SliceTip";

/** A window's slices as coloured cells, each explained on hover. */
export function CheckStrip({ buckets, label }: { buckets: readonly StatsBucket[]; label: string }) {
  const [active, setActive] = useState<{ index: number; anchor: TooltipAnchor } | null>(null);
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "touch" || buckets.length === 0) return;
    const box = event.currentTarget.getBoundingClientRect();
    const index = Math.min(
      buckets.length - 1,
      Math.max(0, Math.floor(((event.clientX - box.left) / box.width) * buckets.length)),
    );
    setActive({
      index,
      anchor: { x: box.left + ((index + 0.5) / buckets.length) * box.width, top: box.top },
    });
  }
  const bucket = active === null ? undefined : buckets[active.index];
  return (
    <div
      className="check-strip"
      role="img"
      aria-label={label}
      onPointerMove={onPointerMove}
      onPointerLeave={() => {
        setActive(null);
      }}
    >
      {buckets.map((slice, index) => (
        <i
          key={slice.start}
          className={`check-cell ${sliceTone(slice)}${active?.index === index ? " active" : ""}`}
        />
      ))}
      <Tooltip anchor={active?.anchor ?? null}>
        {bucket === undefined ? null : <SliceTip bucket={bucket} />}
      </Tooltip>
    </div>
  );
}
