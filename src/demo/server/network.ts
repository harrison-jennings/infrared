import { RESEND_ENDPOINT } from "../../worker/notify/resend";
import type { Assertion, CompiledTopology, Monitor } from "../../shared/topology";

/** Answers a request as the internet would. */
export type Fetch = (input: URL, init: RequestInit) => Promise<Response>;

export interface NetworkOptions {
  topology: CompiledTopology;
  /** The page's origin, where Resend's delivery events go. */
  origin: string;
  /** The monitor that doesn't answer at all. */
  down: string;
  /** Hands a request to the demo's own Worker: Resend's delivery events. */
  worker: (request: Request) => Promise<Response>;
  /** Signs a Resend delivery event's body, as Resend does. */
  signResendEvent: (id: string, timestamp: number, body: string) => Promise<string>;
  /** Calls back later, as Resend's webhooks arrive some seconds after sending. */
  later: (run: () => void, ms: number) => void;
}

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** An HTML page whose first `selector` match satisfies the monitor's assertion. */
function htmlFor(assertion: Extract<Assertion, { type: "html" }>, label: string): string {
  // The demo topology's selectors are a tag, with or without one attribute test: `title`,
  // `link[rel="canonical"]`.
  const match = /^([a-z][a-z0-9-]*)(?:\[([a-z-]+)="([^"]*)"\])?$/.exec(assertion.selector);
  const tag = match?.[1] ?? "div";
  const test = match?.[2] === undefined ? "" : ` ${match[2]}="${match[3] ?? ""}"`;
  const element =
    assertion.attribute === null
      ? `<${tag}${test}>${assertion.comparison === "equals" ? assertion.value : `${label} ${assertion.value}`}</${tag}>`
      : `<${tag}${test} ${assertion.attribute}="${assertion.value}">`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">${element}</head><body></body></html>`;
}

/** What a healthy site answers for this monitor's check. */
function healthyAnswer(monitor: Monitor): Response {
  const { assertion } = monitor;
  if (assertion.type === "exact") {
    return new Response(assertion.value, { status: assertion.expectedStatus });
  }
  if (assertion.type === "html") {
    return new Response(htmlFor(assertion, monitor.label), {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  }
  return new Response(null, { status: 204 });
}

/**
 * The demo's internet. Every monitored site answers as its check expects, after a believable
 * delay, except the one that's down, which never answers. Resend accepts each email, then reports
 * it delivered and opened through the Worker's own signed webhook. Nothing here reaches the real
 * network.
 */
export function simulatedNetwork(options: NetworkOptions): Fetch {
  const monitors = new Map(
    options.topology.monitors.map((monitor) => [new URL(monitor.url).href, monitor] as const),
  );
  const base = new Map(
    options.topology.monitors.map((monitor, index) => [monitor.id, 60 + index * 35] as const),
  );
  let emails = 0;

  const deliveryEvent = async (emailId: string, type: string) => {
    const body = JSON.stringify({
      type,
      created_at: new Date().toISOString(),
      data: { email_id: emailId },
    });
    const id = `msg_${crypto.randomUUID()}`;
    const timestamp = Math.floor(Date.now() / 1000);
    await options.worker(
      new Request(new URL("/hooks/resend", options.origin), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "svix-id": id,
          "svix-timestamp": String(timestamp),
          "svix-signature": `v1,${await options.signResendEvent(id, timestamp, body)}`,
        },
        body,
      }),
    );
  };

  return async (input) => {
    if (input.href === RESEND_ENDPOINT) {
      emails += 1;
      const emailId = `demo-email-${String(emails)}`;
      options.later(() => void deliveryEvent(emailId, "email.delivered"), 4_000);
      options.later(() => void deliveryEvent(emailId, "email.opened"), 15_000);
      await wait(120);
      return Response.json({ id: emailId });
    }
    const monitor = monitors.get(input.href);
    if (monitor === undefined) throw new TypeError("Network connection lost.");
    if (monitor.id === options.down) {
      await wait(40);
      throw new TypeError("Network connection lost.");
    }
    const latency = base.get(monitor.id) ?? 80;
    await wait(Math.round(latency * (1 + Math.random() * 0.6)));
    return healthyAnswer(monitor);
  };
}
