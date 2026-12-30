import { importPKCS8, SignJWT } from "jose";
import { GITHUB_PERMISSIONS } from "../../../shared/connectors";

/**
 * Signing in as infrared's GitHub App, and its only way out: GET requests to api.github.com, and
 * the one POST that mints an installation token. Tokens live only in memory for one read, and are
 * never logged, stored or put in an error.
 */

const API = "https://api.github.com";
const TIMEOUT_MS = 10_000;
/** The largest response read; lists are paged well below this. */
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

export type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

export interface GitHubAppConfig {
  appId: string;
  /** PKCS #8 PEM. */
  privateKey: string;
}

/** An optional Worker variable or secret, or "" when it isn't set (as in Previews). */
export function optionalSetting(env: Env, name: string): string {
  const value: unknown = (env as unknown as Record<string, unknown>)[name];
  return typeof value === "string" ? value.trim() : "";
}

/** The App's sign-in settings, or null until both are set. */
export function githubAppConfig(env: Env): GitHubAppConfig | null {
  const appId = optionalSetting(env, "GITHUB_APP_ID");
  const privateKey = optionalSetting(env, "GITHUB_APP_PRIVATE_KEY");
  return appId === "" || privateKey === "" ? null : { appId, privateKey };
}

export function githubWebhookSecret(env: Env): string {
  return optionalSetting(env, "GITHUB_WEBHOOK_SECRET");
}

/** A failed request, by HTTP status (0 for no response) and path only. */
export class GitHubError extends Error {
  readonly status: number;
  readonly path: string;

  constructor(status: number, path: string) {
    super(`GitHub ${path} answered ${status === 0 ? "nothing" : String(status)}`);
    this.name = "GitHubError";
    this.status = status;
    this.path = path;
  }
}

/** The App's own JWT, valid for nine minutes, backdated a minute for clock drift. */
export async function appJwt(config: GitHubAppConfig, now: number): Promise<string> {
  let key: Awaited<ReturnType<typeof importPKCS8>>;
  try {
    key = await importPKCS8(config.privateKey, "RS256");
  } catch {
    // Never echo the key or the parser's message, which may quote it.
    throw new GitHubError(0, "private key");
  }
  const seconds = Math.floor(now / 1000);
  return new SignJWT({})
    .setProtectedHeader({ alg: "RS256" })
    .setIssuedAt(seconds - 60)
    .setExpirationTime(seconds + 9 * 60)
    .setIssuer(config.appId)
    .sign(key);
}

/** Paths are built by infrared from validated names; anything else is refused. */
function checkedPath(path: string): string {
  if (!path.startsWith("/") || path.includes("//") || path.includes("@") || path.includes("\\")) {
    throw new GitHubError(0, "invalid path");
  }
  return path;
}

async function request(
  fetcher: Fetcher,
  credential: string,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetcher(`${API}${checkedPath(path)}`, {
      method,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${credential}`,
        "User-Agent": "infrared",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new GitHubError(0, path.split("?", 1)[0] ?? path);
  }
  const route = path.split("?", 1)[0] ?? path;
  if (!response.ok) {
    await response.body?.cancel();
    throw new GitHubError(response.status, route);
  }
  const length = Number(response.headers.get("content-length") ?? "0");
  if (length > MAX_RESPONSE_BYTES) {
    await response.body?.cancel();
    throw new GitHubError(response.status, route);
  }
  const raw = await response.text();
  if (raw.length > MAX_RESPONSE_BYTES) throw new GitHubError(response.status, route);
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new GitHubError(response.status, route);
  }
}

/** Requests as the App itself: finding installations and minting their tokens. */
export class GitHubAppClient {
  private readonly fetcher: Fetcher;
  private readonly jwt: string;

  constructor(fetcher: Fetcher, jwt: string) {
    this.fetcher = fetcher;
    this.jwt = jwt;
  }

  /** The installation on a repository, or null when the App isn't installed there. */
  async installation(repository: string): Promise<unknown> {
    try {
      return await request(this.fetcher, this.jwt, "GET", `/repos/${repository}/installation`);
    } catch (error) {
      if (error instanceof GitHubError && error.status === 404) return null;
      throw error;
    }
  }

  /**
   * A token for an installation, limited to these repositories (by name) and to the manifest's
   * read permissions, whatever the installation was granted.
   */
  async token(installationId: number, repositories: readonly string[]): Promise<unknown> {
    return request(
      this.fetcher,
      this.jwt,
      "POST",
      `/app/installations/${String(installationId)}/access_tokens`,
      { repositories, permissions: GITHUB_PERMISSIONS },
    );
  }
}

/** Reads as one installation, with its short-lived token. */
export class GitHubClient {
  private readonly fetcher: Fetcher;
  private readonly token: string;

  constructor(fetcher: Fetcher, token: string) {
    this.fetcher = fetcher;
    this.token = token;
  }

  get(path: string): Promise<unknown> {
    return request(this.fetcher, this.token, "GET", path);
  }
}
