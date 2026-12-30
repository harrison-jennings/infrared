# The System page

**System** shows how infrared itself is doing: whether its cycles run on schedule, what it reads,
how it alerts you and what it uses. It has four tabs, each with its own address: **Overview**,
**Sources**, **Alerts** and **Usage**. A dot on a tab means something there needs attention. On the
other tabs, the header keeps a short line saying whether monitoring is healthy.

## Overview

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/system-overview-dark-1440.webp">
  <img src="../images/system-overview-light-1440.webp" alt="The System page's Overview: monitoring is healthy, four figures about today's cycles, and a tile each for Sources, Alerts and Usage">
</picture>

**The headline** says whether monitoring is healthy, paused, waiting for its first cycle or
stalled, and when the last cycle ran. What to do about each is in
[Running infrared](../guides/running.md#checking-infrareds-own-health).

**The figures:**

- **Cycles today:** how many cycles completed since 00:00 UTC, out of how many were due.
- **Checks today:** how many checks ran, and how many monitors each cycle checks.
- **Self-check:** Passing, or **Check infrared** when every monitor failed the same way in the last
  cycle. That usually means the problem is on infrared's side, not your sites'.
- **Watchdog:** whether the [watchdog](../guides/running.md#watchdog) is set up and answering.

**Sources**, **Alerts** and **Usage** each get a tile with their state; **Open** goes to the tab.
Below them, **Providers** shows the status of the services infrared itself runs on (Cloudflare,
Resend and GitHub), and **Cycle duration** charts how long each cycle took over the last hour.

## Sources

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/system-sources-dark-1440.webp">
  <img src="../images/system-sources-light-1440.webp" alt="The Connectors: a card each, with the GitHub card opened to show its permissions, what it keeps, and each repository it read">
</picture>

**Connectors** has a card for each of [the connectors](../connectors/README.md): which credential
it uses, when it last read, and what it covers. A connector that keeps failing to read turns amber
and says why. Open a card to see what it reads, the permissions it holds, the hosts it connects to,
what it keeps and for how long, and the state of each thing it reads.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/system-reporter-dark-1440.webp">
  <img src="../images/system-reporter-light-1440.webp" alt="A reporter: its endpoint, what it writes, its last report and today's counts, and a ready-made snippet for sending a signed report">
</picture>

**Report it yourself** lists each [reporter](../guides/reporting.md): its endpoint, what it may
write, its last report, and today's reports accepted, duplicated and refused, with the reason for
the last refusal. **Shell** and **Worker** show a snippet that signs and sends a report;
**Copy snippet** copies it. The badge says whether its key is set: without one, its endpoint
answers 404.

## Alerts

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/system-alerts-dark-1440.webp">
  <img src="../images/system-alerts-light-1440.webp" alt="The Alerts card: email through Resend is ready, with its sender, recipients, delivery events, today's count and the last email">
</picture>

**Alerts** shows whether [alert email](../connectors/alert-email.md) is ready, or what's missing:
the sender, who it goes to, whether delivery events are on, how many emails went today out of
the daily cap, and the last email and what happened to it.

**Test zone** runs the [failure drill](../guides/running.md#failure-drill): **Simulate incident**
opens a real incident on a built-in monitor, with real alert emails, and **End simulation** lets
it recover.

## Usage

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/system-usage-dark-1440.webp">
  <img src="../images/system-usage-light-1440.webp" alt="Usage today: Workflow steps, requests, D1 rows written and read, and alert emails, each against a day's share of what's included, all on track">
</picture>

**Usage today** compares what infrared counted today with a day's share of what Workers Paid
includes each month, and alert emails with their cap. Each line shows what's been used so far,
where it's heading by midnight (hatched), and a word for how it's going:

- **On track:** at the expected pace.
- **Above pace:** running more than 15% ahead of the expected pace.
- **High:** heading past 30% of a day's share.
- **Cap reached:** no more alert emails today.

The allowances belong to the whole Cloudflare account, so your other Workers share them. What each
line counts, and what it costs, is in [Costs](../costs.md).

**Also on the tab:**

- **Data retention:** how long each kind of record is kept, and the last daily cleanup.
- **Consoles:** links to this install's Worker, Workflows, database and builds in the Cloudflare
  dashboard, by the Worker name you gave setup, and to its emails in Resend. The GitHub link is
  infrared's own repository, for releases and issues, not your install's.
- **This deployment:** the environment, the deployed version, the release, whether monitoring is
  on, and the topology in use. When a newer release is out, the release says so;
  [updating](../guides/updating.md) explains how to move to it.
