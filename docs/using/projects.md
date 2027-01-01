# Projects

Each project in [the topology](../guides/topology.md) has its own page: how it has done over the
last 7, 30 or 90 days, its map as it is now, and its history as one timeline. Open it from the
project's name or **History** on the [Control Room](control-room.md)'s map.

## The top of the page

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/project-head-dark-1440.webp">
  <img src="../images/project-head-light-1440.webp" alt="The Inkwell project page: its state, what needs attention, its latest commit, and five figures for the last 30 days">
</picture>

The header repeats the project's state, what needs attention and its latest commit from the map,
with a link to its repository and how many endpoints and listings it has. **7 days**, **30 days**
and **90 days** set the range for everything below the header.

**The figures:**

- **Availability:** the share of the time its endpoints weren't in an incident, leaving out
  maintenance, and how long they were down. With more than one endpoint, it's the lowest.
- **Deploys:** how many, and how many came from outside the pipeline, such as rollbacks, rebuilds
  and deploys from a provider's dashboard.
- **Incidents:** how many opened, and the longest.
- **Heartbeats:** how many of its scheduled jobs reported on time, for a project with heartbeats.
- **Commit to live:** the median time from a commit to its last deploy finishing, over the
  commits that went live.
- **Releases:** how many, and how many listings carry the latest, for a project with listings.

A figure reads Not monitored or Not integrated when nothing reads it, such as Availability for a
project with no monitors.

## Activity

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/project-activity-dark-1440.webp">
  <img src="../images/project-activity-light-1440.webp" alt="The activity strip: deploys, releases and downtime on each day of the last 30 days">
</picture>

One line of days: a dot for each deploy, a ring for a failed one or one from outside the
pipeline, a diamond for each release, and a red bar for the minutes down. It shows timing, not
cause. Select a day to go to it in the history.

## Current state

Below the activity is the project's part of the map, as on the Control Room: select a node to open
its panel, or an endpoint to open its monitor. Under it:

- **Open pull requests**, newest first, with their CI and a link to each preview.
- **Monitors:** each endpoint's state and for how long, its response time, and its availability
  over the range.

## History

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/project-history-dark-1440.webp">
  <img src="../images/project-history-light-1440.webp" alt="The project's history: a rollback, a provider incident, an incident, a commit with its stages, and a release">
</picture>

Everything that happened to the project, newest first, grouped by day, each at the time it began:

- **Commits** on the main branch, with their stages and how long each took to go live. **Details**
  opens the commit's panel.
- **Deploys**, including rollbacks, rebuilds and dashboard deploys.
- **Incidents**, with their latest update and the deploys on their path at the time. **Open
  incident** opens its page.
- **Heartbeats** that missed or failed.
- **Releases**, and when each listing picked them up.
- **Providers:** incidents the platforms on the project's path reported.
- **Scheduled:** failed scheduled workflow runs, including runs by hand, and maintenance windows.

The filters at the top show only those kinds; choose more than one to combine them, or
**Everything** to show all. **Show earlier days** goes further back, up to the range. infrared
keeps 90 days.

When a connector hasn't read for a while, the page says so, so a gap isn't taken for a quiet day.
