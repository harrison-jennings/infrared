import { describe, expect, it } from "vitest";
import { type AlertEnv, parseRecipients, readAlertConfig } from "./config";

const valid: AlertEnv = {
  RESEND_API_KEY: "re_test",
  ALERT_RECIPIENTS_JSON: '["alerts@example.com"]',
  ALERT_FROM: "infrared <alerts@infrared.example.com>",
  DASHBOARD_ORIGIN: "https://infrared.example.com",
};

const plain = (address: string) => ({ address, label: null });

describe("parseRecipients", () => {
  it.each<[string, ReturnType<typeof parseRecipients>]>([
    ['["a@example.com"]', [plain("a@example.com")]],
    ['["a@example.com", "b@example.org"]', [plain("a@example.com"), plain("b@example.org")]],
    [
      '[{"email": "a@example.com", "label": "  Personal inbox "}, "b@example.org"]',
      [{ address: "a@example.com", label: "Personal inbox" }, plain("b@example.org")],
    ],
    ['[{"email": "a@example.com"}]', [plain("a@example.com")]],
    ["[]", []],
    ["not json", null],
    ['"a@example.com"', null],
    ['{"to": "a@example.com"}', null],
    ["[42]", null],
    ['["not an address"]', null],
    ['["Name <a@example.com>"]', null],
    ['["a@example.com", "A@example.com"]', null],
    ['["a@x.io","b@x.io","c@x.io","d@x.io","e@x.io","f@x.io"]', null],
  ])("parses %s", (value, expected) => {
    expect(parseRecipients(value)).toEqual(expected);
  });

  it.each([
    ['[{"email": "a@example.com", "label": "a@example.com"}]', "a label that's an address"],
    ['[{"email": "a@example.com", "label": ""}]', "an empty label"],
    ['[{"email": "a@example.com", "label": "   "}]', "a blank label"],
    [`[{"email": "a@example.com", "label": "${"x".repeat(61)}"}]`, "a label over 60 characters"],
    ['[{"email": "a@example.com", "label": "line\\nbreak"}]', "a label with a line break"],
    ['[{"email": "a@example.com", "label": 7}]', "a label that isn't text"],
    ['[{"email": "a@example.com", "name": "Me"}]', "unknown fields"],
    ['[{"label": "Me"}]', "a missing address"],
    ['[["a@example.com"]]', "a nested list"],
  ])("rejects %s (%s)", (value) => {
    expect(parseRecipients(value)).toBeNull();
  });
});

describe("readAlertConfig", () => {
  it("accepts a complete configuration", () => {
    expect(readAlertConfig(valid)).toEqual({
      ok: true,
      config: {
        apiKey: "re_test",
        from: "infrared <alerts@infrared.example.com>",
        dashboardOrigin: "https://infrared.example.com",
        recipients: [{ address: "alerts@example.com", label: null }],
      },
    });
  });

  it.each<[Partial<AlertEnv>, string]>([
    [{ RESEND_API_KEY: "" }, "missing_api_key"],
    [{ RESEND_API_KEY: "   " }, "missing_api_key"],
    [{ ALERT_RECIPIENTS_JSON: "nope" }, "invalid_recipients"],
    [{ ALERT_FROM: "not an address" }, "invalid_sender"],
    [{ DASHBOARD_ORIGIN: "http://infrared.example.com" }, "invalid_dashboard_origin"],
    [{ DASHBOARD_ORIGIN: "https://infrared.example.com/path" }, "invalid_dashboard_origin"],
    [{ DASHBOARD_ORIGIN: "nope" }, "invalid_dashboard_origin"],
  ])("rejects %j as %s", (overrides, problem) => {
    expect(readAlertConfig({ ...valid, ...overrides })).toEqual({ ok: false, problem });
  });

  it("accepts a bare sender address", () => {
    expect(readAlertConfig({ ...valid, ALERT_FROM: "alerts@infrared.example.com" }).ok).toBe(true);
  });
});
