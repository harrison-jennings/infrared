import { useState } from "react";
import { Link } from "react-router";
import type { ProviderTileView } from "../../shared/api";
import { COMPONENT_STATE_WORDS, type ProviderId } from "../../shared/providers";
import { useNow } from "../api";
import { StateIcon } from "../components/StateIcon";
import { RelativeTime } from "../components/Time";
import {
  eventStatusLine,
  IMPACT_WORDS,
  onNodes,
  providerLogo,
  PROVIDER_TONES,
  tileWords,
} from "../topology/provider-words";
import { brandStyle } from "../topology/logos";
import { OffsiteLink } from "../components/OffsiteLink";

/** How many of a provider's open events a tile lists. */
const EVENTS_SHOWN = 3;

function Chevron() {
  return (
    <svg
      className="pv-chev"
      viewBox="0 0 16 16"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

/**
 * One provider's tile. Closed, it gives its state and how many nodes use it; open, the provider's
 * events in its own words, each component the nodes depend on, a link to its status page and a
 * button that filters the map to the nodes it touches.
 */
function ProviderTile({
  tile,
  open,
  onToggle,
  shown,
  onShow,
  failing,
  now,
}: {
  tile: ProviderTileView;
  open: boolean;
  onToggle: () => void;
  shown: boolean;
  onShow: () => void;
  failing: ReadonlySet<string>;
  now: number;
}) {
  const words = tileWords(tile, now, failing);
  const mark = providerLogo(tile.mark);
  const tone = PROVIDER_TONES[tile.state];
  const bodyId = `pv-${tile.provider}`;
  const events = tile.events.slice(0, EVENTS_SHOWN);
  return (
    <div className="pv" data-tone={tone} data-open={open || undefined} style={brandStyle(mark)}>
      <button
        type="button"
        className="pv-head"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={onToggle}
      >
        <span className="pv-logo" aria-hidden="true">
          <svg viewBox="0 0 24 24">
            <path d={mark.path} />
          </svg>
        </span>
        <span className="pv-name">
          {tile.name}
          <small>{words.summary}</small>
        </span>
        <span className="pv-used">{words.used}</span>
        <Chevron />
      </button>
      {open ? (
        <div id={bodyId} className="pv-body">
          {events.length === 0 ? (
            words.where === null ? null : (
              <p className="pv-where">{words.where}</p>
            )
          ) : (
            events.map((event, index) => {
              const impact = IMPACT_WORDS[event.impact];
              const line = eventStatusLine(event, now);
              const meta = [impact, line].filter((part) => part !== null).join(" · ");
              const on = onNodes(tile, failing);
              return (
                <p key={`${event.startedAt}-${event.title}`} className="pv-event">
                  {event.title}
                  <span>{index === 0 ? `${meta} · ${on}` : meta}</span>
                </p>
              );
            })
          )}
          {tile.state === "unknown" ? null : (
            <ul className="pv-components">
              {tile.components.map((component) => {
                const componentTone = PROVIDER_TONES[component.state];
                return (
                  <li key={component.name} data-tone={componentTone}>
                    <span className="pv-component">{component.name}</span>
                    <span className="state-word" data-tone={componentTone}>
                      <StateIcon tone={componentTone} />
                      {COMPONENT_STATE_WORDS[component.state]}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="pv-foot">
            {tile.state === "unknown" ? (
              <Link
                to={`/system/sources?open=${tile.provider === "google-cloud" ? "google-cloud-status" : "statuspage"}`}
              >
                Status feeds
              </Link>
            ) : (
              <OffsiteLink href={tile.events[0]?.url ?? `https://${tile.host}/`}>
                {tile.host}
                <span className="visually-hidden"> (opens in a new tab)</span>
              </OffsiteLink>
            )}
            <button type="button" className="pv-show" aria-pressed={shown} onClick={onShow}>
              {shown ? "Show every node" : "Show on map"}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The providers the map's nodes run on, a tile each, above the map. Tiles start closed; one with
 * something to report takes its state's colour, and opens in place to the provider's events. Any
 * tile can filter the map to the nodes it touches. Nothing here opens a single node, since a
 * provider's report is about all of them.
 */
export function ProvidersBlock({
  tiles,
  provider,
  onProvider,
  failing,
}: {
  tiles: readonly ProviderTileView[];
  /** Nodes whose own status has failed, so a tile can count them among those it touches. */
  failing: ReadonlySet<string>;
  /** The provider the map is filtered to, if any. */
  provider: ProviderId | null;
  onProvider: (provider: ProviderId | null) => void;
}) {
  const now = useNow();
  // Every tile starts closed, so the block keeps its height when a provider's state changes.
  const [opened, setOpened] = useState<ReadonlySet<ProviderId>>(new Set());
  if (tiles.length === 0) return null;
  const read = tiles
    .flatMap((tile) => (tile.state === "unknown" || tile.readAt === null ? [] : [tile.readAt]))
    .sort()[0];

  return (
    <section className="providers" aria-labelledby="providers-heading">
      <div className="providers-head">
        <h3 id="providers-heading">Providers</h3>
        <span>
          What the platforms your nodes run on report
          {read === undefined ? null : (
            <>
              {" · read "}
              <RelativeTime iso={read} />
            </>
          )}
        </span>
      </div>
      <div className="providers-grid">
        {tiles.map((tile) => {
          const open = opened.has(tile.provider);
          return (
            <ProviderTile
              key={tile.provider}
              tile={tile}
              open={open}
              onToggle={() => {
                setOpened((current) => {
                  const next = new Set(current);
                  if (open) next.delete(tile.provider);
                  else next.add(tile.provider);
                  return next;
                });
              }}
              shown={provider === tile.provider}
              onShow={() => {
                onProvider(provider === tile.provider ? null : tile.provider);
              }}
              failing={failing}
              now={now}
            />
          );
        })}
      </div>
    </section>
  );
}
