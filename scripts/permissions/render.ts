import { format, resolveConfig } from "prettier";
import { CONNECTORS, type ConnectorManifest } from "../../src/shared/connectors.ts";

/** The generated part of docs/reference/permissions.md sits between these two lines. */
export const START = "<!-- Generated from src/shared/connectors.ts by npm run docs:permissions -->";
export const END = "<!-- End of generated section -->";

function credential(manifest: ConnectorManifest): string {
  if (manifest.credential === null) return "None";
  const secrets = manifest.credential.secrets.map((name) => `\`${name}\``).join(", ");
  return `${manifest.credential.kind} (${secrets})`;
}

function egress(manifest: ConnectorManifest): string {
  return manifest.egress.kind === "configured"
    ? "the addresses the topology names"
    : list([
        ...manifest.egress.hosts.map((host) => `\`${host}\``),
        ...(manifest.egress.andAlso === undefined ? [] : [manifest.egress.andAlso]),
      ]);
}

function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "a, b and c", or "a; b; and c" when an item has a comma of its own. */
function list(items: string[]): string {
  if (items.length <= 1) return items.join("");
  const separator = items.some((item) => item.includes(",")) ? "; " : ", ";
  const last = items.length > 2 && separator === "; " ? "; and " : " and ";
  return `${items.slice(0, -1).join(separator)}${last}${items[items.length - 1] ?? ""}`;
}

function section(manifest: ConnectorManifest): string {
  const lines = [
    `### ${manifest.name}`,
    "",
    `- **Reads:** ${manifest.reads}.`,
    `- **Credential:** ${credential(manifest)}.`,
    `- **Connects to:** ${egress(manifest)}.`,
    `- **Keeps:** ${list(manifest.stores)}, for ${String(manifest.retentionDays)} days.`,
  ];
  if (manifest.permissions.length > 0) {
    lines.push(
      "",
      "| Permission | Access | Why |",
      "| --- | --- | --- |",
      ...manifest.permissions.map(
        (permission) =>
          `| ${permission.name} | ${sentence(permission.access)} | ${permission.why} |`,
      ),
    );
  }
  return lines.join("\n");
}

/** The connectors' table and one section each, as Markdown, from their manifests. */
export function renderConnectors(): string {
  const manifests = Object.values(CONNECTORS);
  const summary = [
    "| Connector | Credential | Permissions | Connects to |",
    "| --- | --- | --- | --- |",
    ...manifests.map(
      (manifest) =>
        `| [${manifest.name}](#${manifest.name.toLowerCase().replaceAll(" ", "-")}) | ${credential(manifest)} | ${
          manifest.permissions.length === 0
            ? "None"
            : manifest.permissions.map((permission) => permission.name).join("; ")
        } | ${egress(manifest)} |`,
    ),
  ];
  return [summary.join("\n"), ...manifests.map(section)].join("\n\n");
}

/**
 * `document` with its generated section replaced by the current one, formatted as Prettier formats
 * the rest of the docs, so the page stays the same after `npm run format`.
 */
export async function withConnectors(document: string, path: string): Promise<string> {
  const start = document.indexOf(START);
  const end = document.indexOf(END);
  if (start === -1 || end === -1 || end < start) {
    throw new Error("docs/reference/permissions.md has lost its generated section's markers");
  }
  const text = `${document.slice(0, start + START.length)}\n\n${renderConnectors()}\n\n${document.slice(end)}`;
  return format(text, { ...(await resolveConfig(path)), filepath: path });
}
