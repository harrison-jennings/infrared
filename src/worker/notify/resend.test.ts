import { describe, expect, it } from "vitest";
import { RESEND_ENDPOINT, type SendRequest, sendEmail } from "./resend";

const request: SendRequest = {
  apiKey: "re_test_key",
  from: "infrared <alerts@infrared.example.com>",
  to: "alerts@example.com",
  message: {
    subject: "Down: Site (Timed out)",
    text: "Site is down.\n",
    html: "<!doctype html><p>Site is down.</p>",
  },
  idempotencyKey: "incident-opened/site-20261121T0815Z/0",
};

function respond(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = (input: URL, init: RequestInit) => {
    calls.push({ url: input.href, init });
    return Promise.resolve(Response.json(body, { status }));
  };
  return { fetch, calls };
}

describe("sendEmail", () => {
  it("posts one email, HTML with a plain-text version, with the idempotency key", async () => {
    const { fetch, calls } = respond(200, { id: "msg_123" });
    await expect(sendEmail(fetch, request)).resolves.toEqual({
      status: "sent",
      messageId: "msg_123",
    });

    const [call] = calls;
    expect(call?.url).toBe(RESEND_ENDPOINT);
    expect(call?.init.method).toBe("POST");
    expect(call?.init.redirect).toBe("manual");
    const headers = new Headers(call?.init.headers);
    expect(headers.get("authorization")).toBe("Bearer re_test_key");
    expect(headers.get("idempotency-key")).toBe("incident-opened/site-20261121T0815Z/0");
    expect(headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(call?.init.body as string)).toEqual({
      from: "infrared <alerts@infrared.example.com>",
      to: ["alerts@example.com"],
      subject: "Down: Site (Timed out)",
      html: "<!doctype html><p>Site is down.</p>",
      text: "Site is down.\n",
    });
  });

  it("treats a success without an ID as sent", async () => {
    const { fetch } = respond(200, {});
    await expect(sendEmail(fetch, request)).resolves.toEqual({ status: "sent", messageId: null });
  });

  it("reads no more than a small answer", async () => {
    const { fetch } = respond(200, { id: "msg_123", pad: "x".repeat(20_000) });
    await expect(sendEmail(fetch, request)).resolves.toEqual({ status: "sent", messageId: null });
  });

  it("fails on a redirect rather than following it with the key", async () => {
    const { fetch } = respond(302, {});
    await expect(sendEmail(fetch, request)).resolves.toEqual({
      status: "failed",
      code: "http_302",
    });
  });

  it.each<[number, unknown, string, string]>([
    [429, { name: "rate_limit_exceeded", message: "slow down" }, "retry", "rate_limit_exceeded"],
    [429, { name: "daily_quota_exceeded" }, "failed", "daily_quota_exceeded"],
    [429, { name: "monthly_quota_exceeded" }, "failed", "monthly_quota_exceeded"],
    [500, { name: "application_error" }, "retry", "application_error"],
    [503, { name: "service_unavailable" }, "retry", "service_unavailable"],
    [409, { name: "concurrent_idempotent_requests" }, "retry", "concurrent_idempotent_requests"],
    [409, { name: "resource_locked" }, "retry", "resource_locked"],
    [409, { name: "invalid_idempotent_request" }, "failed", "invalid_idempotent_request"],
    [
      403,
      { name: "validation_error", message: "domain not verified" },
      "failed",
      "validation_error",
    ],
    [422, { name: "invalid_parameter" }, "failed", "invalid_parameter"],
    [401, { name: "missing_api_key" }, "failed", "missing_api_key"],
    [502, "<html>bad gateway</html>", "retry", "http_502"],
    [400, { name: "Something With Spaces" }, "failed", "http_400"],
  ])("classifies %i %j as %s (%s)", async (status, body, expected, code) => {
    const { fetch } = respond(status, body);
    await expect(sendEmail(fetch, request)).resolves.toEqual({ status: expected, code });
  });

  it("retries after a network error", async () => {
    const fetch = () => Promise.reject(new TypeError("Network connection lost"));
    await expect(sendEmail(fetch, request)).resolves.toEqual({
      status: "retry",
      code: "network_error",
    });
  });

  it("never returns provider error text", async () => {
    const { fetch } = respond(403, { name: "validation_error", message: "secret detail" });
    const outcome = await sendEmail(fetch, request);
    expect(JSON.stringify(outcome)).not.toContain("secret detail");
  });
});
