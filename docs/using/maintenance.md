# Maintenance windows

A maintenance window covers planned work. During it, the monitors and heartbeats it covers are
still checked and their results recorded, but nothing opens an incident or sends an alert, and
the time doesn't count against availability.

## Scheduling one

**Schedule maintenance** is on the [Incidents page](incidents.md#the-incidents-page) and on each
[monitor's page](monitors.md#a-monitors-page), where the form opens with that monitor already
chosen.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/maintenance-form-dark-1440.webp">
  <img src="../images/maintenance-form-light-1440.webp" alt="The Schedule maintenance form: what's happening, a note, when it starts, how long it lasts, and the monitors and heartbeats it covers">
</picture>

- **What's happening:** a short title, up to 120 characters.
- **Note:** optional, up to 500 characters.
- **Starts:** **Now**, or **Later** with a date and time up to 90 days ahead.
- **How long:** 15 min, 30 min, 1 h, 2 h, 4 h, or **Until I end it**, which lasts at most 24 hours.
  A window lasts at least 5 minutes. The line underneath says when it ends, in your time zone.
- **Monitors and heartbeats:** what it covers, grouped by project. Choose at least one.

Up to 50 windows can be in progress or upcoming at once.

**The title and note are public** when the window covers a service on
[the status page](status-page.md): the page shows the window there, upcoming, in
progress and for 14 days after it ends. Write them for your users.

## While it runs

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/maintenance-banner-dark-1440.webp">
  <img src="../images/maintenance-banner-light-1440.webp" alt="A maintenance banner: the window's title, the monitor it covers, its times, its note, the time left, and Extend and End now">
</picture>

A window in progress shows as a banner on the Incidents page and on the page of each monitor it
covers, with the time left. Its monitors read In maintenance across the dashboard, and the
[Control Room](control-room.md) counts them in its Maintenance tile.

- **Extend** adds 15 minutes, 30 minutes or an hour.
- **End now** ends it straight away. Checks count normally again from the next one.

A check that fails during a window is recorded, and marked Maintenance on the monitor's page, but
it doesn't count towards opening an incident. When the window ends, each monitor starts counting
afresh, so one still failing opens an incident after its usual number of failed checks. An
incident that was already open when the window started carries on, and can still recover.

## Upcoming and completed windows

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/maintenance-list-dark-1440.webp">
  <img src="../images/maintenance-list-light-1440.webp" alt="The Maintenance card: one upcoming window with Edit and Cancel, and two completed windows, one that ended early and one that ran to time">
</picture>

The Incidents page's **Maintenance** card lists upcoming windows, then the ones completed in the
page's range.

- **Edit** changes an upcoming window. Once it has started it can only be extended or ended.
- **Cancel** removes an upcoming window.
- A completed window says whether it ran to time or ended early, and by how much.

Each monitor's page lists its own windows: in progress, upcoming, and the last 3 completed.
