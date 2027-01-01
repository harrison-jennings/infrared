# Questions

## What does it cost?

Cloudflare's Workers Paid plan, US$5 a month for the whole account, and a domain on Cloudflare.
Everything else it needs has a free plan that's enough. infrared aims to use under 30% of what
Workers Paid includes, and uses a few percent with six monitors. See [cost and usage](costs.md).

## Why does it need Workers Paid?

Two reasons: the scheduler that starts a cycle every minute is only on Workers Paid, and a cycle
needs more CPU time than the Free plan's 10 ms. See
[why Workers Paid](costs.md#why-workers-paid).

## Can it check sites that aren't on Cloudflare?

Yes. A monitor checks any public HTTPS address, wherever it's hosted. infrared itself runs on
Cloudflare, and the dashboard needs a domain there.

## Does it check from more than one place?

No. Each monitor gets one request a minute, from wherever Cloudflare runs that minute's cycle.
infrared doesn't check from several regions and compare them.

## Can it check something other than a web address?

Checks are HTTPS requests only, with no TCP, ping or DNS checks. For a scheduled job, such as a
nightly import, a [heartbeat](guides/topology.md#heartbeats) opens an incident when a run doesn't
report in time. The domains connector watches DNS and registration, and emails before a domain
lapses.

## Do I need GitHub?

No. The GitHub connector is optional. The install guide deploys from a GitHub repository with
Workers Builds, so merging deploys; without that, `npx infrared deploy` deploys from your own
machine ([updating](guides/updating.md)).

## Can I send alerts through something other than Resend?

No. Alert email goes through Resend only, and its free plan is enough for infrared's default
cap of 100 emails a day.

## Who can see my dashboard?

Only the people your Cloudflare Access policy lets in. Everyone it lets in can do everything:
there are no roles. The public status page shows only the monitors you mark public, and nothing is
public by default.

## Does infrared send anything to its maintainers?

No. An install contacts only the services it reads and the ones you set up, listed in
[who it talks to](reference/security.md#who-it-talks-to). The one call you might not expect is a
daily check of npm's registry for a newer release, which `updateCheck: false` in `infrared.jsonc`
turns off.

## What happens when Cloudflare itself has an outage?

infrared goes down with it, and can't email you about it. An outside
[watchdog](guides/running.md#watchdog) alerts you when infrared's cycles stop.

## How many sites can it check?

24 monitors, because a cycle has to finish inside its minute even if every check times out. Other
limits are in [limits](reference/limits.md).

## How do I update it?

Raise the `getinfrared` version in `package.json` and merge. Dependabot offers each release as a pull
request, up to about 10 days after it's published, and the System page says when there's a newer
one. See [updating](guides/updating.md#when-a-release-is-offered).

## What's the licence?

MIT. The source is on GitHub.
