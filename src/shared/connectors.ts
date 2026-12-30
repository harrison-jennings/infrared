/**
 * Connectors: the code that reads one kind of outside source and turns it into infrared's own
 * records (see records.ts). Everything infrared shows reads those records, never a provider's
 * response, so a new source needs a connector, not interface changes.
 *
 * Each connector declares a manifest: what it reads, the credential and permissions it needs and
 * why, where it may connect and what it keeps. The System page and the docs show it as written
 * here, so they can't drift from the code. Connectors are compiled in; nothing is loaded at run
 * time. A connector without a credential is still listed, so every outside read is visible.
 */

import type { StatusFormat } from "./providers.ts";

export type ConnectorId =
  | "statuspage"
  | "google-cloud-status"
  | "github"
  | "cloudflare"
  | "listings"
  | "domains"
  | "certificates";

export interface ConnectorPermission {
  /** The permission's name as the provider writes it. */
  name: string;
  access: "read";
  /** What infrared uses it for. */
  why: string;
}

export interface ConnectorManifest {
  id: ConnectorId;
  name: string;
  /** What it reads, in a few words. */
  reads: string;
  /** The credential it needs, as Worker secret names; null for public sources. */
  credential: { kind: string; secrets: string[] } | null;
  permissions: ConnectorPermission[];
  /**
   * Where it may connect: hosts fixed in code, or the addresses the topology names. `andAlso` says
   * which other hosts a fixed connector reaches, for the docs; the System page lists them by name.
   */
  egress: { kind: "fixed"; hosts: string[]; andAlso?: string } | { kind: "configured" };
  /** What it keeps, by record, in lower case: the System page writes them as one list. */
  stores: string[];
  retentionDays: number;
}

export const CONNECTORS: Record<ConnectorId, ConnectorManifest> = {
  statuspage: {
    id: "statuspage",
    name: "Status pages",
    reads: "Atlassian Statuspage summaries",
    credential: null,
    permissions: [],
    egress: { kind: "configured" },
    stores: ["component states", "provider incidents", "maintenance"],
    retentionDays: 90,
  },
  "google-cloud-status": {
    id: "google-cloud-status",
    name: "Google Cloud status",
    reads: "Google Cloud's public incident feed",
    credential: null,
    permissions: [],
    egress: { kind: "fixed", hosts: ["status.cloud.google.com"] },
    stores: ["provider incidents"],
    retentionDays: 90,
  },
  github: {
    id: "github",
    name: "GitHub",
    reads: "CI, builds, deploys and pull requests, through a GitHub App",
    credential: {
      kind: "GitHub App",
      secrets: ["GITHUB_APP_PRIVATE_KEY", "GITHUB_WEBHOOK_SECRET"],
    },
    permissions: [
      { name: "Metadata", access: "read", why: "Required by GitHub for every App" },
      {
        name: "Actions",
        access: "read",
        why: "Workflow runs and their steps; never logs or artifacts",
      },
      { name: "Checks", access: "read", why: "Workers Builds builds and commit details" },
      { name: "Commit statuses", access: "read", why: "Vercel builds and deploys" },
      { name: "Deployments", access: "read", why: "Preview addresses the repository records" },
      { name: "Pull requests", access: "read", why: "Open pull requests" },
    ],
    egress: { kind: "fixed", hosts: ["api.github.com"] },
    stores: ["commits", "runs", "pull requests", "previews"],
    retentionDays: 90,
  },
  cloudflare: {
    id: "cloudflare",
    name: "Cloudflare",
    reads: "Workers' deployments, bindings and cron schedules, through an account API token",
    credential: { kind: "Account API token", secrets: ["CLOUDFLARE_API_TOKEN"] },
    permissions: [
      {
        name: "Workers Metadata Read-Only, specified Workers",
        access: "read",
        why: "Deployments, bindings and cron schedules of the topology's Workers; never their code or secret values",
      },
    ],
    egress: { kind: "fixed", hosts: ["api.cloudflare.com"] },
    stores: ["deployments", "resource bindings and schedules"],
    retentionDays: 90,
  },
  listings: {
    id: "listings",
    name: "Public listings",
    reads: "Live versions on the VS Code Marketplace, Open VSX and npm, from their public APIs",
    credential: null,
    permissions: [],
    egress: {
      kind: "fixed",
      hosts: ["marketplace.visualstudio.com", "open-vsx.org", "registry.npmjs.org"],
    },
    stores: ["live versions and the versions listed"],
    retentionDays: 90,
  },
  domains: {
    id: "domains",
    name: "Domains",
    reads:
      "Listed domains' name servers, DNSSEC and addresses over DNS over HTTPS, and their registration from the registries' RDAP servers",
    credential: null,
    permissions: [],
    egress: {
      kind: "fixed",
      hosts: ["cloudflare-dns.com", "data.iana.org"],
      andAlso: "the RDAP server IANA's file names for each domain",
    },
    stores: ["name servers and their changes", "DNSSEC", "expiry, registrar and status codes"],
    retentionDays: 90,
  },
  certificates: {
    id: "certificates",
    name: "Certificates",
    reads:
      "Certificates issued for monitored HTTPS hosts, from Certificate Transparency logs through SSLMate's Cert Spotter API",
    // Public, and read without a key. An install past Cert Spotter's free use can set
    // CERTSPOTTER_API_KEY, which the System page then shows.
    credential: null,
    permissions: [],
    egress: { kind: "fixed", hosts: ["api.certspotter.com"] },
    stores: ["each host's newest certificate: its dates, issuer and names"],
    retentionDays: 90,
  },
};

/**
 * The GitHub App permissions the connector's manifest allows, as GitHub names them. The credential
 * guard stops the connector if an installation has any other, or any of these above read.
 */
export const GITHUB_PERMISSIONS: Readonly<Record<string, "read">> = {
  metadata: "read",
  actions: "read",
  checks: "read",
  statuses: "read",
  deployments: "read",
  pull_requests: "read",
};

/** The connector that reads a feed format. */
export function connectorFor(format: StatusFormat): "statuspage" | "google-cloud-status" {
  return format === "statuspage" ? "statuspage" : "google-cloud-status";
}
