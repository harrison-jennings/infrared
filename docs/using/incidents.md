# Incidents

An incident opens when a monitor's checks fail several times in a row, or when a heartbeat
doesn't report in time or reports a failure. infrared emails you when it opens and again when it
recovers. In between, its page shows what failed, what changed around it, and where to look next.

How many failures open an incident and how many passes recover it is set per monitor and heartbeat
(`incidentPolicy` in [the topology](../guides/topology.md#monitors)). For monitors, both are 2 by
default.

## The Incidents page

**Incidents** in the main navigation shows what's open now and what recovered recently. The
navigation shows how many are open.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/incidents-dark-1440.webp">
  <img src="../images/incidents-light-1440.webp" alt="The Incidents page: filters, six figures for the last 30 days, downtime by day, and two open incidents">
</picture>

- **Filters:** 7, 30 or 90 days, one monitor, or one reason, such as Timed out or Network error.
  The range is remembered in this browser. The monitor and reason are in the page's address, so a
  filtered view can be bookmarked or shared. **Clear filters** shows everything again.
- **The figures** cover what the filters show:
  - **Open now:** the open incidents.
  - **Incidents:** how many opened in the range.
  - **Total downtime:** the minutes monitors spent in incidents. Heartbeats don't count, because
    a missed job doesn't mean a site was down.
  - **Median time to recover:** for recovered incidents only.
  - **Maintenance:** windows in progress, and how many are upcoming.
  - **Longest:** the longest incident, and what it was on.
- **Downtime by day** puts each incident's minutes on the day it opened. Maintenance windows show
  hatched and are never counted as downtime. With the chart focused, the arrow keys step through
  the days.
- **Open incidents** are listed next. Each shows the reason, when it opened, what happened to its
  alert email, how long it has been open, and the latest update if one was written. Select one to
  open its page.
- **Maintenance:** windows in progress, then upcoming and completed ones. **Schedule maintenance**
  sets one up: see [Maintenance windows](maintenance.md).
- **Recovered** lists the incidents that recovered in the range, by the day they opened, newest
  first, with how long each lasted and what happened to its emails: sent, delivered, opened,
  bounced or failed, or not sent. Delivered and opened appear only once
  [Resend's webhook](../connectors/alert-email.md#delivery-events-delivered-opened-bounced) is
  set up.

## An incident's page

The top of the page says what's wrong and for how long.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/incident-head-dark-1440.webp">
  <img src="../images/incident-head-light-1440.webp" alt="An open incident's header: its name, Open with a running clock, the latest update's status, and five figures">
</picture>

- **The header** shows the monitor, a running clock while it's open, or how long it lasted once
  it recovered, and the latest update's status. Below it are the reason, the project, and a
  link to the monitor or heartbeat.
- **The figures:** the first failed check, when the incident opened and recovered, how long it
  lasted, and how many checks failed. For a heartbeat, when its run was due and how many runs
  missed or failed.

### Where to look

What infrared knew when the incident opened, and where to go next.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/incident-look-dark-1440.webp">
  <img src="../images/incident-look-light-1440.webp" alt="Where to look: what infrared saw, links to investigate, and the deploys and provider incident happening at the same time">
</picture>

- **What infrared saw:**
  - **Last passed** and **First failed:** when the endpoint last answered properly, and the
    first check that didn't.
  - **Response:** what came back, if anything.
  - **Since then:** whether every check since has failed.
  - **Certificate**, **DNS**, **DNSSEC** and **Domain:** what infrared last read of them, when it
    reads them.
  - **Scope:** whether this endpoint failed alone. When every monitor fails together, the fault
    is usually infrared or the network it checks from, not your sites.

  A heartbeat's incident shows its last report, when it was due, how long it had to report, and
  its reporter.

- **Investigate** links straight to the places to look: the Worker's logs, recent builds and
  deploys, recent commits and the site itself. Which links appear depends on the
  [connectors](../connectors/README.md) you've set up and where the monitor sits in the topology.
- **Happening at the same time** lists the deploys and provider incidents on the failing
  endpoint's path, from before the incident to after it. A bar beside each one shows when it ran
  against the incident. A deploy just before an incident opened is often the cause.
- **Check again now** runs one check straight away, and shows its result under What infrared
  saw. That check isn't recorded, so it never opens or recovers an incident. Each monitor can be
  checked this way once every 30 seconds.
- **Copy summary** copies a plain-text summary, with a link to the incident, ready to paste into
  a chat or a ticket.

### Checks and emails

- **Checks around the incident** charts every check from shortly before the incident to its
  recovery: passes by response time, and failures. With the chart focused, the arrow keys step
  through the checks. A heartbeat's incident shows **History** instead: each time it was due, and
  whether it reported.
- **Email alerts** lists each email, who it went to, and what happened to it.

### Timeline and updates

The timeline puts everything in order: deploys, the failed checks, the incident opening, its
emails, your updates and notes, and its recovery.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/incident-timeline-dark-1134.webp">
  <img src="../images/incident-timeline-light-1134.webp" alt="An incident's timeline, with two updates and an internal note, and the form for adding to it">
</picture>

**Write an update** at the top of the page goes to the form under the timeline. You can add two
kinds of entry there:

- **Update:** for the people who use the site. Pick a status (Investigating, Identified,
  Monitoring or Resolved) and say what's happening. If the monitor is on the
  [public status page](status-page.md), the update appears there with the incident; the
  form says whether it will.
- **Internal note:** only in infrared, never on the status page. Use it for what you found,
  tried or linked.

Web and email addresses become links. Each entry can be edited or deleted later. Deleting an
update also removes it from the status page.

Resolved doesn't close an incident. An incident recovers only when its checks pass again, so if
you post Resolved while infrared still sees failures, the form says so, and the incident stays
open here and on the status page until they pass.

When an incident recovers with no updates, the form points that out. The status page then shows
it resolved with no explanation.

## Failure drills

A drill opens a practice incident on purpose, to check that alerts arrive. Its incidents are
marked **Drill**, have no updates and nothing to investigate. See
[the failure drill](../guides/running.md#failure-drill).
