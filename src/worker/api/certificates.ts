import type {
  AttachedItemView,
  CertificatesStatusView,
  CertificateView,
  DomainSourceView,
  ProjectItemView,
} from "../../shared/api";
import {
  CERTIFICATE_STALE_AFTER_MS,
  certificateHost,
  certificateWarning,
} from "../../shared/certificates";
import type { Monitor, Project, TopologyNode } from "../../shared/topology";
import { readCertificatesState } from "../connectors/certificates/state";
import { optionalSetting } from "../connectors/github/app";
import { readCertificates } from "../db/certificates";

function readView(
  read: { attemptedAt: string; readAt: string | null; problem: string | null } | undefined,
  now: number,
): DomainSourceView {
  const readAt = read?.readAt ?? null;
  return {
    readAt,
    attemptedAt: read?.attemptedAt ?? null,
    problem: read?.problem ?? null,
    stale: readAt === null || now - Date.parse(readAt) >= CERTIFICATE_STALE_AFTER_MS,
  };
}

/** Each host's certificate as last read, with the connector's state. */
export async function certificatesStatus(
  db: D1Database,
  env: Env,
  hosts: readonly string[],
  now: number,
): Promise<CertificatesStatusView> {
  if (hosts.length === 0) {
    return { key: "off", pausedUntil: null, hosts: [] };
  }
  const [stored, state] = await Promise.all([readCertificates(db), readCertificatesState(db)]);
  return {
    key: optionalSetting(env, "CERTSPOTTER_API_KEY") === "" ? "off" : "on",
    pausedUntil:
      state.pausedUntil !== null && Date.parse(state.pausedUntil) > now ? state.pausedUntil : null,
    hosts: hosts.map((host): CertificateView => {
      const row = stored.find((entry) => entry.host === host);
      const read = state.hosts.find((entry) => entry.host === host);
      const certificate =
        row === undefined
          ? null
          : {
              notBefore: row.notBefore,
              notAfter: row.notAfter,
              issuer: row.issuer,
              issuerDn: row.issuerDn,
              names: row.names,
            };
      return {
        host,
        certificate,
        found: read?.found ?? null,
        read: readView(read, now),
        warning: certificate === null ? null : certificateWarning(certificate, now),
      };
    }),
  };
}

/** The certificate of a monitored address's HTTPS host, or null when none is read for it. */
export function hostCertificate(
  views: readonly CertificateView[],
  url: string,
): CertificateView | null {
  const host = certificateHost(url);
  return host === null ? null : (views.find((view) => view.host === host) ?? null);
}

/** An endpoint's row for its host's certificate while renewal is overdue. */
export function certificateAttachments(
  node: TopologyNode,
  monitor: Monitor | undefined,
  views: readonly CertificateView[],
): AttachedItemView[] {
  if (node.kind !== "endpoint" || monitor?.enabled !== true) return [];
  const view = hostCertificate(views, monitor.url);
  if (view?.warning == null) return [];
  return [
    { kind: "certificate", id: `${node.id}:certificate`, host: view.host, warning: view.warning },
  ];
}

/**
 * A project's header items for each of its enabled monitors' hosts whose certificate renewal is
 * overdue: one per host, linked to the first endpoint on it.
 */
export function certificateItems(
  project: Project,
  monitors: ReadonlyMap<string, Monitor>,
  views: readonly CertificateView[],
): ProjectItemView[] {
  const items: ProjectItemView[] = [];
  const seen = new Set<string>();
  for (const node of project.nodes) {
    if (node.kind !== "endpoint" || node.monitor === undefined) continue;
    const monitor = monitors.get(node.monitor);
    if (monitor?.enabled !== true) continue;
    const view = hostCertificate(views, monitor.url);
    if (view?.warning == null || seen.has(view.host)) continue;
    seen.add(view.host);
    items.push({
      kind: "certificate-warning",
      node: node.id,
      monitor: monitor.id,
      host: view.host,
      warning: view.warning,
    });
  }
  return items;
}
