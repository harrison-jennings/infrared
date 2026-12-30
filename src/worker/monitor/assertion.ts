import type { Assertion, ExactAssertion, HtmlAssertion } from "../../shared/topology";

export type AssertionFailure = "unexpected_status" | "assertion_failed";

export type AssertionResult = { passed: true } | { passed: false; reason: AssertionFailure };

/** What a check read from a response. The rest of the body is never downloaded or stored. */
export interface ObservedResponse {
  status: number;
  /** At most the assertion's `maxBytes` from the start of the body; empty for a status check. */
  body: Uint8Array;
  /** Whether the body continued beyond the bytes that were read. */
  truncated: boolean;
}

const PASSED: AssertionResult = { passed: true };

function failed(reason: AssertionFailure): AssertionResult {
  return { passed: false, reason };
}

export async function evaluateAssertion(
  assertion: Assertion,
  response: ObservedResponse,
): Promise<AssertionResult> {
  switch (assertion.type) {
    case "status":
      return response.status >= 200 && response.status <= 299
        ? PASSED
        : failed("unexpected_status");
    case "exact":
      return evaluateExact(assertion, response);
    case "html":
      return evaluateHtml(assertion, response);
  }
}

function evaluateExact(assertion: ExactAssertion, response: ObservedResponse): AssertionResult {
  if (response.status !== assertion.expectedStatus) return failed("unexpected_status");
  if (response.truncated) return failed("assertion_failed");
  return new TextDecoder().decode(response.body) === assertion.value
    ? PASSED
    : failed("assertion_failed");
}

async function evaluateHtml(
  assertion: HtmlAssertion,
  response: ObservedResponse,
): Promise<AssertionResult> {
  if (response.status < 200 || response.status > 299) return failed("unexpected_status");

  const actual = await readFirstMatch(
    assertion.selector,
    assertion.attribute,
    response.body.subarray(0, assertion.maxBytes),
  );
  if (actual === null) return failed("assertion_failed");

  const matches =
    assertion.comparison === "equals"
      ? actual === assertion.value
      : actual.endsWith(assertion.value);
  return matches ? PASSED : failed("assertion_failed");
}

/**
 * Returns the named attribute of the first element matching `selector`, or that element's text
 * (trimmed, with whitespace runs collapsed) when `attribute` is null. Returns null if no element
 * matches, the attribute is absent, or the element's text is cut off before its end tag.
 */
export async function readFirstMatch(
  selector: string,
  attribute: string | null,
  html: Uint8Array,
): Promise<string | null> {
  let state: "searching" | "capturing" | "done" = "searching";
  let text = "";
  let result: string | null = null;

  const rewriter = new HTMLRewriter().on(selector, {
    element(element) {
      if (state !== "searching") return;
      if (attribute !== null) {
        result = element.getAttribute(attribute);
        state = "done";
        return;
      }
      try {
        element.onEndTag(() => {
          result = text.replace(/\s+/g, " ").trim();
          state = "done";
        });
        state = "capturing";
      } catch {
        // Void elements (such as <meta>) have no end tag and no text.
        result = "";
        state = "done";
      }
    },
    text(chunk) {
      if (state === "capturing") text += chunk.text;
    },
  });

  await rewriter.transform(new Response(html)).arrayBuffer();
  return result;
}
