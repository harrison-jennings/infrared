import { type PointerEvent, useState } from "react";
import type { NodeProviderView } from "../../shared/api";
import { useNow } from "../api";
import { Tooltip, type TooltipAnchor } from "../components/Tooltip";
import { brandStyle } from "./logos";
import { chipWords, PROVIDER_TONES, providerLogo } from "./provider-words";

/**
 * What a provider reports about a node, beside the node's own status and never in place of it:
 * the provider's mark and a dot in the provider's state colour (hollow when unknown). The words
 * are in its tooltip and in the node's label, which screen readers read.
 */
export function ProviderChip({ view }: { view: NodeProviderView }) {
  const now = useNow();
  const [anchor, setAnchor] = useState<TooltipAnchor | null>(null);
  const mark = providerLogo(view.mark);
  const words = chipWords(view, now);
  function show(event: PointerEvent<HTMLSpanElement>) {
    if (event.pointerType === "touch") return;
    const box = event.currentTarget.getBoundingClientRect();
    setAnchor({ x: box.left + box.width / 2, top: box.top });
  }
  return (
    <span
      className="pchip"
      data-tone={PROVIDER_TONES[view.state]}
      style={brandStyle(mark)}
      aria-hidden="true"
      onPointerEnter={show}
      onPointerLeave={() => {
        setAnchor(null);
      }}
    >
      <svg viewBox="0 0 24 24">
        <path d={mark.path} />
      </svg>
      <i />
      <Tooltip anchor={anchor}>
        <span className="tooltip-line" data-tone={PROVIDER_TONES[view.state]}>
          {words.headline}
        </span>
        {words.detail === null ? null : <span className="tooltip-text">{words.detail}</span>}
        {words.when === null ? null : <span className="tooltip-meta">{words.when}</span>}
      </Tooltip>
    </span>
  );
}

/** The chips' words for a node's label, read by screen readers in place of the chips. */
export function chipLabel(views: readonly NodeProviderView[], now: number): string {
  return views
    .map((view) => {
      const words = chipWords(view, now);
      return [words.headline, words.detail, words.when].filter((part) => part !== null).join(". ");
    })
    .join(". ");
}
