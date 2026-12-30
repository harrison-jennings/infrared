import type { ListingRecord } from "../../../shared/records";
import type { ExtensionListingNode, PackageListingNode } from "../../../shared/topology";

/*
 * Maps the marketplaces' public API responses to listing records. Only the live version, when it
 * was published and the versions listed are kept; nothing about who published it.
 */

/** Versions kept per listing. */
export const LISTED_VERSIONS = 20;

/** A listing node to read: an extension by publisher.name, or an npm package by its name. */
export type ListingTarget =
  | ({ node: string } & Pick<ExtensionListingNode, "marketplace" | "extension">)
  | ({ node: string } & Pick<PackageListingNode, "marketplace" | "package">);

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
  // The topology's pattern keeps a package name to characters a URL takes as they are.
  if (target.marketplace === "npm") return `https://www.npmjs.com/package/${target.package}`;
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

/** A pre-release version, such as 1.2.0-rc.1, which a listing's versions leave out. */
function preRelease(version: string): boolean {
  return /^[^+]*-/.test(version);
}

/**
 * An npm registry document: the version its `latest` dist-tag names, when that was published, and
 * its newest versions by publish time, pre-releases left out.
 */
export function mapNpm(body: unknown, target: ListingTarget): ListingRecord | null {
  const document = object(body);
  if (document === null) return null;
  const latest = text(object(document["dist-tags"])?.latest);
  const times = object(document.time) ?? {};
  const versions = Object.keys(object(document.versions) ?? {})
    .filter((version) => VERSION.test(version) && !preRelease(version))
    .map((version) => ({ version, at: time(times[version]) }))
    .sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""));
  const version = latest !== null && VERSION.test(latest) ? latest : null;
  return {
    node: target.node,
    version,
    publishedAt: version === null ? null : time(times[version]),
    versions: versions.slice(0, LISTED_VERSIONS).map((entry) => entry.version),
    url: listingUrl(target),
  };
}

/**
 * An npm package's dist-tags, read when its registry document is too large to fetch: only the
 * version `latest` names, without when it was published or the versions before it.
 */
export function mapNpmTags(body: unknown, target: ListingTarget): ListingRecord | null {
  const tags = object(body);
  if (tags === null) return null;
  const latest = text(tags.latest);
  const version = latest !== null && VERSION.test(latest) ? latest : null;
  return {
    node: target.node,
    version,
    publishedAt: null,
    versions: version === null ? [] : [version],
    url: listingUrl(target),
  };
}
