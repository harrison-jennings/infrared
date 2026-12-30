import type { CompiledTopology } from "../../../shared/topology";
import { deleteListingsOutside, upsertListing } from "../../db/listings";
import { type FetchLike, readCapped } from "../status/feeds";
import { type ListingTarget, mapMarketplace, mapNpm, mapNpmTags, mapOpenVsx } from "./map";
import { type ListingRead, readListingsState, recordListingsState } from "./state";

export const LISTING_TIMEOUT_MS = 10_000;
/**
 * The Marketplace and npm list every version a listing has had, so their answers can be large. An
 * npm document past it is read from the package's dist-tags instead.
 */
export const LISTING_MAX_BYTES = 2 * 1024 * 1024;

const NPM_REGISTRY = "https://registry.npmjs.org";

const MARKETPLACE_QUERY =
  "https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery";

/** Every listing node in the topology. */
export function listingTargets(topology: Pick<CompiledTopology, "projects">): ListingTarget[] {
  return topology.projects.flatMap((project) =>
    project.nodes.flatMap((node): ListingTarget[] =>
      node.kind === "listing"
        ? [
            node.marketplace === "npm"
              ? { node: node.id, marketplace: node.marketplace, package: node.package }
              : { node: node.id, marketplace: node.marketplace, extension: node.extension },
          ]
        : [],
    ),
  );
}

class ListingError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`listing read failed: ${String(status)}`);
    this.status = status;
  }
}

/** An answer past LISTING_MAX_BYTES. */
class ListingTooLarge extends ListingError {
  constructor() {
    super(0);
  }
}

/** One request to a marketplace: no credentials, a timeout, no redirects and a size cap. */
async function requestJson(fetcher: FetchLike, url: URL, init: RequestInit): Promise<unknown> {
  const signal = AbortSignal.timeout(LISTING_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetcher(url, { ...init, redirect: "manual", signal });
  } catch {
    throw new ListingError(0);
  }
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new ListingError(response.status);
  }
  const body = await readCapped(response, LISTING_MAX_BYTES).catch(() => {
    throw new ListingError(0);
  });
  if (body === null) throw new ListingTooLarge();
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new ListingError(0);
  }
}

/** An npm package's registry document, or its dist-tags when the document is too large. */
async function readNpm(fetcher: FetchLike, target: ListingTarget & { marketplace: "npm" }) {
  // A scoped name's slash is encoded, as the registry expects; the topology allows no other
  // character a URL would change.
  const name = target.package.replace("/", "%2f");
  const init = { method: "GET", headers: { accept: "application/json" } };
  try {
    return mapNpm(await requestJson(fetcher, new URL(`${NPM_REGISTRY}/${name}`), init), target);
  } catch (error) {
    if (error instanceof ListingError && error.status === 404) return null;
    if (!(error instanceof ListingTooLarge)) throw error;
  }
  return mapNpmTags(
    await requestJson(fetcher, new URL(`${NPM_REGISTRY}/-/package/${name}/dist-tags`), init),
    target,
  );
}

async function readOne(fetcher: FetchLike, target: ListingTarget) {
  if (target.marketplace === "npm") return readNpm(fetcher, target);
  if (target.marketplace === "open-vsx") {
    const [namespace = "", name = ""] = target.extension.split(".");
    const body = await requestJson(
      fetcher,
      new URL(
        `https://open-vsx.org/api/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`,
      ),
      { method: "GET", headers: { accept: "application/json" } },
    );
    return mapOpenVsx(body, target);
  }
  // Flags: versions (0x1) and their properties (0x10), to leave pre-releases out.
  const body = await requestJson(fetcher, new URL(MARKETPLACE_QUERY), {
    method: "POST",
    headers: {
      accept: "application/json;api-version=7.2-preview.1",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      filters: [
        { criteria: [{ filterType: 7, value: target.extension }], pageNumber: 1, pageSize: 1 },
      ],
      flags: 0x1 | 0x10,
    }),
  });
  return mapMarketplace(body, target);
}

function readProblem(error: unknown): string {
  return error instanceof ListingError && error.status !== 0
    ? `Read failed · HTTP ${String(error.status)}`
    : "Read failed";
}

export interface ListingsSummary {
  listings: number;
  read: number;
}

/**
 * Reads each listing node's live version from its marketplace's public API. A listing that fails
 * keeps its last read; one that isn't found is recorded as listing nothing. Never throws on a
 * marketplace's answer.
 */
export async function readListings(
  db: D1Database,
  fetcher: FetchLike,
  topology: Pick<CompiledTopology, "projects">,
  now: number,
): Promise<ListingsSummary> {
  const at = new Date(now).toISOString();
  const targets = listingTargets(topology);
  const previous = await readListingsState(db);
  const reads: ListingRead[] = [];
  const statements: D1PreparedStatement[] = [];
  for (const target of targets) {
    try {
      const listing = await readOne(fetcher, target);
      if (listing === null) {
        reads.push({ node: target.node, problem: "Not found on the marketplace" });
        continue;
      }
      statements.push(upsertListing(db, listing, at));
      reads.push({ node: target.node, problem: null });
    } catch (error) {
      reads.push({ node: target.node, problem: readProblem(error) });
    }
  }
  const complete = reads.every((read) => read.problem === null);
  await db.batch([
    ...statements,
    deleteListingsOutside(
      db,
      targets.map((target) => target.node),
    ),
    recordListingsState(db, {
      attemptedAt: at,
      lastReadAt: complete ? at : (previous?.lastReadAt ?? null),
      listings: reads,
    }),
  ]);
  return { listings: targets.length, read: reads.filter((read) => read.problem === null).length };
}
