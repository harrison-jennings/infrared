import type { ListingRecord } from "../../../shared/records";
import type { Marketplace } from "../../../shared/topology";

/*
 * Maps the marketplaces' public API responses to listing records. Only the live version, when it
 * was published and the versions listed are kept; nothing about who published it.
 */

/** Versions kept per listing. */
export const LISTED_VERSIONS = 20;

export interface ListingTarget {
  node: string;
  marketplace: Marketplace;
  /** publisher.name, as the topology writes it. */
  extension: string;
}

function object(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown, max = 64): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= max ? value : null;
}

/** A time the marketplace wrote, as an ISO timestamp; null if it isn't one. */
function time(value: unknown): string | null {
  const raw = text(value);
  if (raw === null) return null;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

/** A version as the marketplaces write them: digits and dots, with an optional suffix. */
const VERSION = /^\d+(\.\d+){0,3}([-+][0-9A-Za-z.-]{1,32})?$/;

/** The listing's public page. */
export function listingUrl(target: ListingTarget): string {
  const [publisher = "", name = ""] = target.extension.split(".");
  return target.marketplace === "open-vsx"
    ? `https://open-vsx.org/extension/${encodeURIComponent(publisher)}/${encodeURIComponent(name)}`
    : `https://marketplace.visualstudio.com/items?itemName=${encodeURIComponent(target.extension)}`;
}

/**
 * A VS Code Marketplace extension query's answer. Versions come newest first, one per target
 * platform; pre-releases (a version property the Marketplace sets) are left out.
 */
export function mapMarketplace(body: unknown, target: ListingTarget): ListingRecord | null {
  const results = object(body)?.results;
  const first = Array.isArray(results) ? object(results[0]) : null;
  const extensions = first?.extensions;
  const extension = Array.isArray(extensions) ? object(extensions[0]) : null;
  if (extension === null) return null;
  const versions: { version: string; at: string | null }[] = [];
  for (const raw of Array.isArray(extension.versions) ? (extension.versions as unknown[]) : []) {
    const entry = object(raw);
    const version = text(entry?.version);
    if (entry === null || version === null || !VERSION.test(version)) continue;
    const properties = Array.isArray(entry.properties) ? (entry.properties as unknown[]) : [];
    const preRelease = properties.some((property) => {
      const pair = object(property);
      return pair?.key === "Microsoft.VisualStudio.Code.PreRelease" && pair.value === "true";
    });
    if (preRelease || versions.some((seen) => seen.version === version)) continue;
    versions.push({ version, at: time(entry.lastUpdated) });
  }
  const live = versions[0];
  return {
    node: target.node,
    version: live?.version ?? null,
    publishedAt: live?.at ?? null,
    versions: versions.slice(0, LISTED_VERSIONS).map((entry) => entry.version),
    url: listingUrl(target),
  };
}

/** An Open VSX extension's answer: its newest version, when it was published, and all versions. */
export function mapOpenVsx(body: unknown, target: ListingTarget): ListingRecord | null {
  const extension = object(body);
  if (extension === null) return null;
  const version = text(extension.version);
  const all = object(extension.allVersions);
  const versions = Object.keys(all ?? {}).filter((key) => VERSION.test(key));
  return {
    node: target.node,
    version: version !== null && VERSION.test(version) ? version : null,
    publishedAt: time(extension.timestamp),
    versions: versions.slice(0, LISTED_VERSIONS),
    url: listingUrl(target),
  };
}
