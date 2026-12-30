/**
 * Requests to Cloudflare's API with the connector's read-only account token: GET only, to the one
 * fixed host, no redirects, with a timeout and a size cap. Errors carry an HTTP status and a path,
 * never the token or a response body.
 */

const API = "https://api.cloudflare.com/client/v4";
const TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 2_000_000;

export type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

/** A failed request, by HTTP status (0 for no response) and path only. */
export class CloudflareError extends Error {
  readonly status: number;
  readonly path: string;

  constructor(status: number, path: string) {
    super(`Cloudflare ${path} answered ${status === 0 ? "nothing" : String(status)}`);
    this.name = "CloudflareError";
    this.status = status;
    this.path = path;
  }
}

/** Paths are built by infrared from validated names; anything else is refused. */
function checkedPath(path: string): string {
  if (!path.startsWith("/") || path.includes("//") || path.includes("@") || path.includes("\\")) {
    throw new CloudflareError(0, "invalid path");
  }
  return path;
}

export class CloudflareClient {
  private readonly fetcher: Fetcher;
  private readonly token: string;
  private readonly accountId: string;

  constructor(fetcher: Fetcher, token: string, accountId: string) {
    this.fetcher = fetcher;
    this.token = token;
    this.accountId = accountId;
  }

  private async send(path: string): Promise<Response> {
    const full = `/accounts/${this.accountId}${checkedPath(path)}`;
    try {
      return await this.fetcher(`${API}${full}`, {
        method: "GET",
        headers: { Authorization: `Bearer ${this.token}`, "User-Agent": "infrared" },
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new CloudflareError(0, path);
    }
  }

  /** A path's `result`, from Cloudflare's envelope. */
  async get(path: string): Promise<unknown> {
    const response = await this.send(path);
    if (!response.ok) {
      await response.body?.cancel();
      throw new CloudflareError(response.status, path);
    }
    const length = Number(response.headers.get("content-length") ?? "0");
    if (length > MAX_RESPONSE_BYTES) {
      await response.body?.cancel();
      throw new CloudflareError(response.status, path);
    }
    const raw = await response.text();
    if (raw.length > MAX_RESPONSE_BYTES) throw new CloudflareError(response.status, path);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new CloudflareError(response.status, path);
    }
    if (typeof body !== "object" || body === null || !("result" in body)) {
      throw new CloudflareError(response.status, path);
    }
    return body.result;
  }

  /**
   * Only the HTTP status a path answers, its body discarded unread: for the guard's probe that the
   * token can't read Worker code.
   */
  async status(path: string): Promise<number> {
    const response = await this.send(path);
    await response.body?.cancel();
    return response.status;
  }
}
