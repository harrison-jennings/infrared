# The public status page

The status page is what your users see: how each service you've listed is now, its last 90 days,
what's being done about an outage, and planned maintenance. It's served by its own Worker from a
snapshot the monitoring cycle writes each minute, so it stays up whatever happens to the
dashboard. Nothing is on it until you list it [in the topology](../guides/topology.md#the-public-status-page);
setting it up is in [the status page guide](../guides/status-page.md).

**The header** has your page's title, linking to your site if you gave a link, and links to up to
four profiles, such as GitHub.

## Happening now

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/status-now-dark-1440.webp">
  <img src="../images/status-now-light-1440.webp" alt="Happening now: an outage on Inkwell with two updates, Identified and Investigating, and a maintenance window in progress with its note">
</picture>

When nothing is wrong, the page leads with **All systems operational**. Otherwise **Happening
now** shows each open incident on a listed service, with how long it has been going and every
update you've [posted as public](incidents.md#timeline-and-updates), newest first. Internal notes
are never shown. A maintenance window in progress shows here too, with its times, the services it
covers and its note.

## Services

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/status-services-dark-1440.webp">
  <img src="../images/status-services-light-1440.webp" alt="Services: the Atlas group with three services, each operational, with its uptime and a bar for each of the last 90 days">
</picture>

Each listed service shows its name, its state (Operational, Outage, In maintenance or No data),
its uptime over the last 90 days, and a bar for each day:

- **Green:** no downtime.
- **Amber:** down for less than 30 minutes.
- **Red:** down for 30 minutes or more.
- **Hatched:** planned maintenance, which isn't counted against uptime.
- **Grey:** no data yet.

Hover over a bar for that day's uptime and how long the service was down. A group gathers
services under one heading, with a summary such as Operational or 1 of 3 down; a service without
a group has a card of its own. The monitored address is never shown, only the name you gave it.

## Planned maintenance and past incidents

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/status-past-dark-1440.webp">
  <img src="../images/status-past-light-1440.webp" alt="Past incidents: one resolved incident on Compass docs, with when it happened and how long it lasted">
</picture>

**Planned maintenance** lists upcoming [windows](maintenance.md) that cover a listed service,
with their times, the services they cover and their note.

**Past incidents** covers the last 14 days: each resolved incident and each completed maintenance
window, newest first, with how long it lasted. Open one to see its updates, or its note.

## Times and freshness

Times are shown in the visitor's own time zone, which the footer names. Without JavaScript, they're
in the page's `timeZone` from the topology instead.

The footer says when the page was last updated. If five minutes pass without a new snapshot, it
turns amber: the page is fine, but monitoring isn't writing.
[The status page guide](../guides/status-page.md#when-the-page-says-its-out-of-date) says what to
check.

The page follows the visitor's light or dark setting.
