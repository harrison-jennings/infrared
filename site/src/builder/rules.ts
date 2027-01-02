/**
 * What the builder calls each field of topology.yml, and what it says when a value isn't one the
 * schema takes. The form's labels and the YAML tab's issues both come from here, so a field reads
 * the same wherever it's named. The limits themselves (patterns, lengths, ranges) are the schema's.
 */
import type { SchemaNode } from "../../../scripts/schema/fields.ts";

export interface Rule {
  /** The field's name in the form. */
  label: string;
  /** What to write when the value doesn't match the schema's pattern. */
  shape?: string;
}

const ID: Rule = {
  label: "ID in the file",
  shape: "Lower-case letters, digits and single hyphens, such as example-site.",
};

const WORKFLOW = "A file name ending in .yml or .yaml, such as deploy.yml. Leave out the folder.";
const CRON = "Five fields: minute, hour, day of month, month, day of week, such as 0 3 * * *.";

/** By schema path, as scripts/schema/fields.ts writes it, such as `projects[].label`. */
export const RULES: Readonly<Record<string, Rule>> = {
  "safety.maxEnabledMonitors": { label: "Most enabled monitors" },
  "safety.dailyAlertEmailCap": { label: "Most alert emails a day" },
  "alertEmail.timeZone": { label: "Time zone" },
  "statusPage.title": { label: "Page title" },
  "statusPage.link": { label: "Title links to" },
  "statusPage.icon": {
    label: "Icon",
    shape: "A file in your install's icons folder, such as /icons/example.svg.",
  },
  "statusPage.timeZone": { label: "Time zone" },
  "statusPage.profiles[].platform": { label: "Profile" },
  "statusPage.profiles[].url": { label: "Profile address" },
  "providers.<name>": { label: "Provider ID", shape: "Lower-case letters, digits and hyphens." },
  "providers.cloudflare.locations": {
    label: "Cloudflare data centres",
    shape: "Three capital letters, such as SYD.",
  },
  "providers.vercel.locations": {
    label: "Vercel data centres",
    shape: "Three capital letters and a digit, such as SYD1.",
  },
  "providers.<name>.name": { label: "Provider name" },
  "providers.<name>.statuspage": {
    label: "Status page address",
    shape: "https:// and the host only, such as https://status.example.com.",
  },
  "providers.<name>.groups": { label: "Groups" },
  "cloudflare.workersDev": {
    label: "workers.dev subdomain",
    shape: "Lower-case letters, digits and hyphens, not starting or ending with a hyphen.",
  },
  "cloudflare.accountId": { label: "Account ID", shape: "32 characters, only 0–9 and a–f." },
  "reporters[].id": { ...ID },
  "reporters[].label": { label: "Name" },
  "reporters[].dailyCap": { label: "Most reports a day" },
  privacy: { label: "Commit messages and error lines" },
  "projects[].id": { ...ID },
  "projects[].label": { label: "Name" },
  "projects[].repository": {
    label: "GitHub repository",
    shape: "Write it as owner/name, such as example-org/site.",
  },
  "projects[].icon": {
    label: "Icon",
    shape: "A file in your install's icons folder, such as /icons/example.svg.",
  },
  "projects[].nodes": { label: "Nodes" },
  "projects[].edges": { label: "Connections" },
  "projects[].nodes[].id": { ...ID },
  "projects[].nodes[].kind": { label: "Kind" },
  "projects[].nodes[].label": { label: "Name on the map" },
  "projects[].nodes[].pipeline": { label: "How it deploys" },
  "projects[].nodes[].platform": { label: "Where it runs" },
  "projects[].nodes[].marketplace": { label: "Marketplace" },
  "projects[].nodes[].extension": {
    label: "Extension ID",
    shape: "Publisher and name with a dot between, such as acme.notes.",
  },
  "projects[].nodes[].package": {
    label: "Package name",
    shape: "Its npm name in lower case, with its scope if it has one, such as @acme/cli.",
  },
  "projects[].nodes[].step": {
    label: "Publishing step",
    shape: "The job's or step's name as the run shows it, up to 200 characters.",
  },
  "projects[].nodes[].monitor": { label: "Monitor" },
  "projects[].nodes[].tool": { label: "Tool" },
  "projects[].nodes[].tool.name": { label: "Tool name" },
  "projects[].nodes[].tool.mark": { label: "Logo" },
  "projects[].nodes[].source": { label: "Read by" },
  "projects[].nodes[].source.connector": { label: "Read by" },
  "projects[].nodes[].source.worker": {
    label: "Worker's name",
    shape: "Lower-case letters, digits and hyphens, as Cloudflare names it.",
  },
  "projects[].nodes[].source.workflow": { label: "Workflow file", shape: WORKFLOW },
  "projects[].nodes[].source.project": {
    label: "Vercel project",
    shape: "Lower-case letters, digits, dots, underscores and hyphens, as Vercel names it.",
  },
  "projects[].nodes[].source.checks": { label: "Post-deploy checks", shape: WORKFLOW },
  "projects[].nodes[].source.ignore": { label: "Workflows to ignore", shape: WORKFLOW },
  "projects[].nodes[].source.rebuilds": { label: "Also rebuilds without a new commit" },
  "projects[].nodes[].source.reporter": { label: "Reporter" },
  "projects[].nodes[].providers": { label: "Provider status" },
  "projects[].nodes[].providers[].provider": { label: "Provider" },
  "projects[].nodes[].providers[].components": { label: "Services" },
  "projects[].nodes[].providers[].regions": {
    label: "Regions",
    shape: "Lower-case region names, such as australia-southeast1.",
  },
  "projects[].nodes[].schedules": { label: "Schedules" },
  "projects[].nodes[].schedules[].name": { label: "What it does" },
  "projects[].nodes[].schedules[].cron": { label: "Schedule", shape: CRON },
  "projects[].nodes[].schedules[].timezone": { label: "Time zone" },
  "projects[].edges[].from": { label: "From" },
  "projects[].edges[].to": { label: "To" },
  "projects[].edges[].relationship": { label: "Relationship" },
  "monitors[].id": { ...ID },
  "monitors[].label": { label: "Name in alerts" },
  "monitors[].project": { label: "Project" },
  "monitors[].url": { label: "Address" },
  "monitors[].public": { label: "On the status page" },
  "monitors[].public.name": { label: "Public name" },
  "monitors[].public.group": { label: "Group" },
  "monitors[].public.link": { label: "Name links to" },
  "monitors[].enabled": { label: "Enabled" },
  "monitors[].timeoutMs": { label: "Timeout" },
  "monitors[].assertion": { label: "Passes when" },
  "monitors[].assertion.type": { label: "Passes when it returns" },
  "monitors[].assertion.selector": { label: "Element" },
  "monitors[].assertion.attribute": {
    label: "Attribute",
    shape: "An attribute name, such as content or href.",
  },
  "monitors[].assertion.equals": { label: "Equals" },
  "monitors[].assertion.endsWith": { label: "Ends with" },
  "monitors[].assertion.value": { label: "Whole body" },
  "monitors[].assertion.expectedStatus": { label: "Status code" },
  "monitors[].assertion.maxBytes": { label: "Bytes read" },
  "monitors[].incidentPolicy.failuresToOpen": { label: "Failures before an incident" },
  "monitors[].incidentPolicy.successesToRecover": { label: "Passes before it recovers" },
  "heartbeats[].id": { ...ID },
  "heartbeats[].label": { label: "Name" },
  "heartbeats[].project": { label: "Project" },
  "heartbeats[].on": { label: "Shown under" },
  "heartbeats[].reporter": { label: "Reported by" },
  "heartbeats[].cron": { label: "Schedule", shape: CRON },
  "heartbeats[].timezone": { label: "Time zone" },
  "heartbeats[].every": {
    label: "Every",
    shape: "A number and m, h or d, such as 30m, 6h or 1d.",
  },
  "heartbeats[].grace": {
    label: "Can report late by",
    shape: "A number and m or h, such as 15m or 2h.",
  },
  "heartbeats[].incidentPolicy.failuresToOpen": { label: "Missed runs before an incident" },
  "heartbeats[].incidentPolicy.successesToRecover": { label: "Passes before it recovers" },
  "domains[].name": {
    label: "Domain",
    shape: "A registered name in lower case, such as example.com.",
  },
  "domains[].renews": { label: "Renews on", shape: "A date as YYYY-MM-DD." },
};

/** The rule for a schema path, falling back to the last part of the path as its label. */
export function ruleFor(path: string): Rule {
  const rule = RULES[path];
  if (rule !== undefined) return rule;
  const last = path.split(".").pop() ?? path;
  return { label: last.replace(/\[\]$/, "") };
}

/** A data path, such as ["projects", 0, "label"], as its schema path, `projects[].label`. */
export function schemaPath(
  path: readonly (string | number)[],
  mapKeys: ReadonlySet<string> = BUILT_IN_MAP_KEYS,
): string {
  let out = "";
  path.forEach((part, index) => {
    if (typeof part === "number") {
      out += "[]";
      return;
    }
    // A provider declared by its own ID is `providers.<name>`.
    const name =
      path[index - 1] === "providers" && index === 1 && !mapKeys.has(part) ? "<name>" : part;
    out += out === "" ? name : `.${name}`;
  });
  return out;
}

const BUILT_IN_MAP_KEYS: ReadonlySet<string> = new Set(["cloudflare", "vercel"]);

/** A value's first problem against its schema, in the builder's words; null when it has none. */
export function problemWith(value: unknown, schema: SchemaNode, rule: Rule): string | null {
  if (value === undefined || value === "" || value === null) return null;
  if (typeof value === "string") {
    if (schema.maxLength !== undefined && Array.from(value).length > schema.maxLength)
      return `Up to ${String(schema.maxLength)} characters.`;
    if (schema.minLength !== undefined && Array.from(value).length < schema.minLength)
      return `At least ${String(schema.minLength)} characters.`;
    if (schema.pattern !== undefined && !new RegExp(schema.pattern, "u").test(value))
      return rule.shape ?? "Not in the form this field takes.";
    if (schema.enum !== undefined && !schema.enum.includes(value))
      return `One of ${schema.enum.join(", ")}.`;
  }
  if (typeof value === "number") {
    if (schema.type === "integer" && !Number.isInteger(value)) return "A whole number.";
    if (schema.minimum !== undefined && value < schema.minimum)
      return range(schema.minimum, schema.maximum);
    if (schema.maximum !== undefined && value > schema.maximum)
      return range(schema.minimum, schema.maximum);
  }
  return null;
}

function range(min: number | undefined, max: number | undefined): string {
  if (min !== undefined && max !== undefined)
    return `From ${min.toLocaleString("en-AU")} to ${max.toLocaleString("en-AU")}.`;
  if (min !== undefined) return `At least ${min.toLocaleString("en-AU")}.`;
  return `At most ${String(max)}.`;
}
