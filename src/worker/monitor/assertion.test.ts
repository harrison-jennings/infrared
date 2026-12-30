import { describe, expect, it } from "vitest";
import topology from "../../generated/topology.json";
import type { CompiledTopology, ExactAssertion, HtmlAssertion } from "../../shared/topology";
import { evaluateAssertion, type ObservedResponse, readFirstMatch } from "./assertion";

const encoder = new TextEncoder();

function observed(body: string, status = 200, truncated = false): ObservedResponse {
  return { status, body: encoder.encode(body), truncated };
}

const canonical: HtmlAssertion = {
  type: "html",
  selector: 'link[rel="canonical"]',
  attribute: "href",
  comparison: "equals",
  value: "https://www.example.com/",
  maxBytes: 4096,
};

const titleSuffix: HtmlAssertion = {
  type: "html",
  selector: "title",
  attribute: null,
  comparison: "endsWith",
  value: "· design system · example",
  maxBytes: 4096,
};

const health: ExactAssertion = { type: "exact", value: "ok", expectedStatus: 200, maxBytes: 64 };

describe("status-only checks", () => {
  it.each([200, 204, 299])("passes %i", async (status) => {
    expect(await evaluateAssertion({ type: "status" }, observed("", status))).toEqual({
      passed: true,
    });
  });

  it.each([199, 301, 404, 500])("fails %i as an unexpected status", async (status) => {
    expect(await evaluateAssertion({ type: "status" }, observed("", status))).toEqual({
      passed: false,
      reason: "unexpected_status",
    });
  });
});

describe("html assertions comparing an attribute", () => {
  it.each([
    ["double-quoted attributes", '<link rel="canonical" href="https://www.example.com/">'],
    ["attributes in a different order", '<link href="https://www.example.com/" rel="canonical">'],
    ["single quotes", "<link rel='canonical' href='https://www.example.com/'>"],
    ["unquoted attributes", "<link rel=canonical href=https://www.example.com/>"],
    [
      "extra attributes and whitespace",
      '<link\n  data-x="1"\n  rel="canonical"\n  href="https://www.example.com/" />',
    ],
  ])("passes with %s", async (_name, link) => {
    const page = `<!doctype html><html><head><title>Example</title>${link}</head><body></body></html>`;
    await expect(evaluateAssertion(canonical, observed(page))).resolves.toEqual({ passed: true });
  });

  it("fails when the attribute has a different value", async () => {
    const page = '<head><link rel="canonical" href="https://other.example.com/"></head>';
    await expect(evaluateAssertion(canonical, observed(page))).resolves.toEqual({
      passed: false,
      reason: "assertion_failed",
    });
  });

  it("fails when no element matches", async () => {
    const page = "<head><title>Example</title></head>";
    await expect(evaluateAssertion(canonical, observed(page))).resolves.toMatchObject({
      reason: "assertion_failed",
    });
  });

  it("fails when the matching element lacks the attribute", async () => {
    const page = '<head><link rel="canonical"></head>';
    await expect(evaluateAssertion(canonical, observed(page))).resolves.toMatchObject({
      reason: "assertion_failed",
    });
  });

  it("compares only the first matching element", async () => {
    const page =
      '<link rel="canonical" href="https://other.example.com/"><link rel="canonical" href="https://www.example.com/">';
    await expect(evaluateAssertion(canonical, observed(page))).resolves.toMatchObject({
      reason: "assertion_failed",
    });
  });

  it("ignores markup beyond maxBytes", async () => {
    const page = `${" ".repeat(64)}<link rel="canonical" href="https://www.example.com/">`;
    await expect(
      evaluateAssertion({ ...canonical, maxBytes: 64 }, observed(page)),
    ).resolves.toMatchObject({ reason: "assertion_failed" });
  });

  it.each([301, 404, 500, 503])("reports status %i as an unexpected status", async (status) => {
    const page = '<link rel="canonical" href="https://www.example.com/">';
    await expect(evaluateAssertion(canonical, observed(page, status))).resolves.toEqual({
      passed: false,
      reason: "unexpected_status",
    });
  });

  it("accepts any 2xx status", async () => {
    const page = '<link rel="canonical" href="https://www.example.com/">';
    await expect(evaluateAssertion(canonical, observed(page, 203))).resolves.toEqual({
      passed: true,
    });
  });

  it("accepts a page that continues beyond the bytes read", async () => {
    const page = '<link rel="canonical" href="https://www.example.com/">';
    await expect(evaluateAssertion(canonical, observed(page, 200, true))).resolves.toEqual({
      passed: true,
    });
  });
});

describe("html assertions comparing text", () => {
  it("passes when the text ends with the value", async () => {
    const page = "<head><title>overview · design system · example</title></head>";
    await expect(evaluateAssertion(titleSuffix, observed(page))).resolves.toEqual({ passed: true });
  });

  it("trims and collapses whitespace before comparing", async () => {
    const page = "<title>\n    overview  ·  design system\n    · example\n  </title>";
    await expect(evaluateAssertion(titleSuffix, observed(page))).resolves.toEqual({
      passed: true,
    });
    await expect(
      evaluateAssertion(
        { ...titleSuffix, value: "overview · design system · example" },
        observed(page),
      ),
    ).resolves.toEqual({ passed: true });
  });

  it("supports exact text comparison", async () => {
    const page = "<title>Example</title>";
    await expect(
      evaluateAssertion({ ...titleSuffix, comparison: "equals", value: "Example" }, observed(page)),
    ).resolves.toEqual({ passed: true });
  });

  it("treats void elements as having empty text", async () => {
    const page = '<meta name="generator" content="x"><title>Example</title>';
    await expect(
      evaluateAssertion(
        { ...titleSuffix, selector: "meta", comparison: "equals", value: "Example" },
        observed(page),
      ),
    ).resolves.toMatchObject({ reason: "assertion_failed" });
  });

  it("fails when the text does not end with the value", async () => {
    const page = "<title>overview · something else</title>";
    await expect(evaluateAssertion(titleSuffix, observed(page))).resolves.toMatchObject({
      reason: "assertion_failed",
    });
  });

  it("fails when the element is cut off before its end tag", async () => {
    const page = "<title>overview · design system · example";
    await expect(evaluateAssertion(titleSuffix, observed(page))).resolves.toMatchObject({
      reason: "assertion_failed",
    });
  });
});

describe("exact assertions", () => {
  it("passes on the expected status and body", async () => {
    await expect(evaluateAssertion(health, observed("ok"))).resolves.toEqual({ passed: true });
  });

  it("reports a different status as an unexpected status", async () => {
    await expect(evaluateAssertion(health, observed("ok", 503))).resolves.toEqual({
      passed: false,
      reason: "unexpected_status",
    });
  });

  it.each([
    ["a different body", "error"],
    ["a trailing newline", "ok\n"],
    ["an empty body", ""],
  ])("fails with %s", async (_name, body) => {
    await expect(evaluateAssertion(health, observed(body))).resolves.toEqual({
      passed: false,
      reason: "assertion_failed",
    });
  });

  it("fails when the body is longer than maxBytes", async () => {
    await expect(evaluateAssertion(health, observed("ok", 200, true))).resolves.toEqual({
      passed: false,
      reason: "assertion_failed",
    });
  });
});

describe("production topology", () => {
  const htmlAssertions = (topology as CompiledTopology).monitors.flatMap((monitor) =>
    monitor.assertion.type === "html" ? [[monitor.id, monitor.assertion] as const] : [],
  );

  it.each(htmlAssertions)("uses a selector HTMLRewriter accepts (%s)", async (_id, assertion) => {
    await expect(
      readFirstMatch(assertion.selector, assertion.attribute, encoder.encode("<html></html>")),
    ).resolves.toBeNull();
  });
});
