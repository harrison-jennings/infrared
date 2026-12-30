import { describe, expect, it } from "vitest";
import { allFields } from "../../../scripts/schema/fields.ts";
import { RULES } from "./rules.ts";
import { TOPOLOGY_FIELDS } from "./yaml.ts";

/**
 * The fields the form has no control for: the lists and objects that only hold other fields, the
 * file's version, and those that take a single value.
 */
const NO_CONTROL = new Set([
  "version",
  "projects",
  "monitors",
  "heartbeats",
  "reporters",
  "domains",
  "providers",
  "providers.cloudflare",
  "providers.vercel",
  "safety",
  "alertEmail",
  "statusPage",
  "statusPage.profiles",
  "cloudflare",
  "monitors[].method",
  "monitors[].intervalSeconds",
  "monitors[].incidentPolicy",
  "heartbeats[].incidentPolicy",
]);

describe("the builder's fields", () => {
  it("names every field topology.yml takes, so a new one gets a place in the form", () => {
    const missing = [...new Set(allFields(TOPOLOGY_FIELDS).map((field) => field.path))].filter(
      (path) => !NO_CONTROL.has(path) && RULES[path] === undefined,
    );
    expect(missing).toEqual([]);
  });
});
