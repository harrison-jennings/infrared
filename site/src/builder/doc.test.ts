import { describe, expect, it } from "vitest";
import { edit, lineOf, parse } from "./doc.ts";
import { EXAMPLE_YAML } from "./example.ts";
import { checkTopology } from "./issues.ts";
import { addNode, BLANK_YAML, nameProject, setRepository } from "./ops.ts";

const COMMENTED = `# Our services
version: 1
projects:
  - id: site # the marketing site
    label: Site
    repository: example-org/site
    nodes:
      - { id: repo, kind: repository, label: site, source: { connector: github } }
    edges: []
monitors: []
`;

describe("editing topology.yml in place", () => {
  it("keeps comments and layout when a value changes", () => {
    const next = edit(COMMENTED, [{ path: ["projects", 0, "label"], value: "Marketing site" }]);
    expect(next).toContain("# Our services");
    expect(next).toContain("id: site # the marketing site");
    expect(next).toContain("label: Marketing site");
    expect(next).toContain(
      "- { id: repo, kind: repository, label: site, source: { connector: github } }",
    );
  });

  it("puts a new key where the schema puts it", () => {
    const next = edit(COMMENTED, [{ path: ["projects", 0, "icon"], value: "/icons/site.svg" }]);
    const lines = next.split("\n");
    expect(lines.indexOf("    icon: /icons/site.svg")).toBe(
      lines.indexOf("    repository: example-org/site") + 1,
    );
    const top = edit(COMMENTED, [{ path: ["privacy"], value: "minimal" }]);
    expect(top.split("\n").indexOf("privacy: minimal")).toBeLessThan(
      top.split("\n").indexOf("projects:"),
    );
  });

  it("writes a new node like the nodes beside it", () => {
    const parsed = parse(COMMENTED);
    const { edits } = addNode(parsed.data ?? {}, 0, "delivery", 0, {
      label: "Deploy",
      pipeline: "github-actions",
    });
    const next = edit(COMMENTED, edits);
    expect(next).toContain(
      "- { id: site-deploy, kind: delivery, label: Deploy, pipeline: github-actions }",
    );
    expect(next).toContain("- { from: repo, to: site-deploy, relationship: deploys-through }");
  });

  it("takes a key out when its value is cleared", () => {
    const next = edit(COMMENTED, [{ path: ["projects", 0, "label"], value: undefined }]);
    expect(next).not.toContain("label: Site");
  });

  it("finds the line a path is on", () => {
    const parsed = parse(COMMENTED);
    expect(lineOf(parsed, ["projects", 0, "repository"])).toBe(6);
    expect(lineOf(parsed, ["projects", 0, "nodes", 0])).toBe(8);
  });
});

describe("checking topology.yml", () => {
  it("passes the example", () => {
    expect(checkTopology(parse(EXAMPLE_YAML)).issues).toEqual([]);
  });

  it("places a schema issue on its field and its line", () => {
    const text = EXAMPLE_YAML.replace("repository: example-org/inkwell", "repository: /inkwell");
    const { issues } = checkTopology(parse(text));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      message: "Write it as owner/name, such as example-org/site.",
      path: ["projects", 0, "repository"],
      line: 5,
      step: "projects",
      where: "Inkwell › GitHub repository",
    });
  });

  it("places a compiler issue on the node it names", () => {
    const text = EXAMPLE_YAML.replace(
      "pipeline: github-actions }",
      "pipeline: github-actions, source: { connector: github } }",
    );
    const { issues } = checkTopology(parse(text));
    expect(issues).toHaveLength(1);
    expect(issues[0]?.owner).toEqual({ kind: "node", project: 0, node: 4 });
    expect(issues[0]?.message).toBe("Workflow file is needed.");
    expect(issues[0]?.path).toEqual(["projects", 0, "nodes", 4, "source", "workflow"]);
    expect(issues[0]?.missing).toBe(true);
  });

  it("names the node in a compiler issue that's about no one field", () => {
    const text = EXAMPLE_YAML.replace(
      "pipeline: github-actions }",
      "pipeline: github-actions, tool: { name: Jenkins } }",
    );
    const { issues } = checkTopology(parse(text));
    expect(issues).toHaveLength(1);
    expect(issues[0]?.owner).toEqual({ kind: "node", project: 0, node: 4 });
    expect(issues[0]?.message).toContain("“Release”");
  });

  it("says an empty field is needed, in the builder's words", () => {
    const text = EXAMPLE_YAML.replace(
      "pipeline: workers-builds }",
      'pipeline: workers-builds, schedules: [{ name: "", cron: "0 3 * * *" }] }',
    );
    const { issues } = checkTopology(parse(text));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      message: "What it does is needed.",
      path: ["projects", 0, "nodes", 1, "schedules", 0, "name"],
      missing: true,
    });
  });

  it("places an unknown time zone on its field", () => {
    const { issues } = checkTopology(
      parse(`${EXAMPLE_YAML}\nalertEmail:\n  timeZone: Mars/Olympus\n`),
    );
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      message: "Not a time zone. Pick one from the list.",
      path: ["alertEmail", "timeZone"],
      owner: { kind: "settings", section: "alertEmail" },
      step: "settings",
      missing: false,
    });
    expect(
      checkTopology(parse(`${EXAMPLE_YAML}\nalertEmail:\n  timeZone: Australia/Melbourne\n`))
        .issues,
    ).toEqual([]);
  });

  it("says what a blank project needs", () => {
    let text = BLANK_YAML;
    const data = () => parse(text).data ?? {};
    const issues = checkTopology(parse(text)).issues.map((one) => one.message);
    expect(issues).toContain("Name is needed.");
    text = edit(text, nameProject(data(), 0, "Lead Lens"));
    text = edit(text, setRepository(data(), 0, "harrison-jennings/leadlens"));
    expect(text).toContain("id: lead-lens");
    expect(text).toContain("label: leadlens");
    expect(checkTopology(parse(text)).issues).toEqual([]);
  });
});
