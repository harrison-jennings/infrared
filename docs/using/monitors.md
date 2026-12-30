# Monitors

**Monitors** lists every monitor, heartbeat and domain in [the topology](../guides/topology.md),
with how each has done over a range you choose. Each monitor has its own page, and **Export**
gives the same figures as CSV or a printable summary.

## The Monitors page

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/monitors-dark-1440.webp">
  <img src="../images/monitors-light-1440.webp" alt="The Monitors page: search, Status and Project filters, the range, Export, and a table of seven monitors with their state, availability, response times and checks">
</picture>

**At the top:**

- **Search monitors** matches a monitor's name, host or project.
- **Status** shows only monitors in one state, and **Project** only one project's.
- **1 h**, **24 h**, **7 d**, **30 d** and **90 d** set the range for every figure on the page. The
  range is kept in this browser; the search and filters start afresh.

**The table:**

- **Status:** Operational, Suspect, Outage, In maintenance or Not checked. Under it: how long an
  outage has lasted, how many checks have failed while Suspect, or when maintenance ends.
- **Monitor:** its host and project. Select a row to open the monitor's page.
- **Availability:** the share of the range not spent in an incident, leaving out maintenance.
  Under it, the share of checks that passed.
- **Median response:** a line of response times across the range, then the median. Times are
  approximate.
- **Checks:** a bar for each slice of the range, which the heading gives. Amber when some checks
  in it failed, red when at least half did, and hatched when it was mostly maintenance. Hover over
  a bar for its checks and its last failure.
- **Last check:** how long ago the monitor was checked.

Select a column's heading to sort by it; select it again to reverse the order. On a small screen,
**Sort** does the same.

### Heartbeats

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/monitors-heartbeats-dark-1440.webp">
  <img src="../images/monitors-heartbeats-light-1440.webp" alt="The Heartbeats table: three scheduled jobs with their state, how often they reported on time, their schedule and the last 14 days">
</picture>

A [heartbeat](../guides/topology.md#heartbeats) is a scheduled job that reports each run. The table shows
its latest run (Reported, Late, Missed, Failed, Running or Not reported yet), how often it
reported on time in the range, its schedule in its own time zone, a bar each time it was due, and
how long ago it last reported. The search and filters above apply here too.

### Domains

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/monitors-domains-dark-1440.webp">
  <img src="../images/monitors-domains-light-1440.webp" alt="A domain card: its hosts, a name server change, its renewal date, and its DNS and registration details">
</picture>

Each registered domain your monitors use gets a card, with what [the domain checks](../connectors/domains.md)
read: name servers and when they last changed, whether every host resolves, DNSSEC, the
registrar, the renewal date and the registry's status codes. Warnings show at the top right, such
as a name server change, broken DNSSEC or a renewal coming up. **Read** says when DNS and the
registration were last read; a read that keeps failing says so, with when it'll try again.

### Export

**Export** downloads the page's figures for the range you've chosen:

- **CSV:** each monitor's availability, checks, incidents, minutes in an incident and response
  times.
- **Heartbeats CSV:** for each heartbeat, how many times it was due and how many runs were on
  time, late, missed or failed.
- **Printable summary:** opens [the summary](#the-printable-summary).

Times in the CSV files are in UTC.

## A monitor's page

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/monitor-head-dark-1440.webp">
  <img src="../images/monitor-head-light-1440.webp" alt="A monitor in an outage: its state and a name server warning, the open incident, the range, and five figures for the last 24 hours">
</picture>

**The header:** the monitor's state, any certificate or domain warning, its project, the request
it makes, and when it was last checked.

- **Schedule maintenance** opens [the form](maintenance.md) with this monitor already chosen.
- **Check again now** runs one check straight away and shows what it saw in place of the last
  check. Its result isn't stored, so it never opens or closes an incident. After a check, the
  button counts down 30 seconds before it can run again.
- **Open the site** opens the monitored address in a new tab.

An open incident shows under the header, with its reason and how long it has been open. Select it
to open [the incident](incidents.md#an-incidents-page).

**The range** (1 h to 90 d) sets everything below it. **The figures:** availability, the share of
checks that passed, the median and 95th percentile response times, and how many incidents were
open in the range.

### Response time and failed checks

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/monitor-response-dark-1440.webp">
  <img src="../images/monitor-response-light-1440.webp" alt="The response time chart over 24 hours: the median line, the 95th percentile band, and a row of checks ending in three failures">
</picture>

The chart shows the median response time as a line and the 95th percentile as a band, with a row
of checks underneath, coloured as on the Monitors page. With the chart focused, the
arrow keys step through it.

**Failed checks** lists the latest failures, most recent first: when, why, and how long the
response took. A failure during maintenance is marked Maintenance.

### What's checked

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/monitor-checked-dark-1134.webp">
  <img src="../images/monitor-checked-light-1134.webp" alt="What's checked: the request, what makes a check pass, the timeout, the schedule and when incidents open and recover">
</picture>

The monitor as the topology defines it: the request, what makes a check pass, the timeout, how
often it runs, and how many failed checks open an incident and how many passing checks recover it.
To change any of it, change [the topology](../guides/topology.md#monitors).

**Also on the page:**

- **Certificate:** who issued the host's certificate, what it covers and when it expires, from
  [Certificate Transparency logs](../connectors/certificates.md).
- **Domain:** the host's domain, as on the Monitors page.
- **Maintenance:** windows in progress and upcoming, and the last 3 completed. **Schedule for this
  monitor** opens the form.
- **Incidents:** the latest 5. **All for this monitor** opens the Incidents page filtered to it.

## The printable summary

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/summary-dark-1440.webp">
  <img src="../images/summary-light-1440.webp" alt="The summary for the last 30 days: average availability, incidents, time in incidents, median time to recover, and a table of monitors">
</picture>

A one-page report for the range, to share or keep: average availability, how many incidents,
the time spent in them and the median time to recover, then a table for monitors, one for
heartbeats, and the incidents. It shows the dates it covers and when it was generated.

**Print or save as PDF** opens the browser's print dialog. The printout is always light and leaves
out the buttons.
