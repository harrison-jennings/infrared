# The Control Room

The Control Room is the dashboard's home page: how everything is now, what's open, and a map of
each project from its repository to its live addresses.

## How it is now

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/control-status-dark-1440.webp">
  <img src="../images/control-status-light-1440.webp" alt="The top of the Control Room: inkwell.example.com is down, monitors by state, and the last 60 cycles">
</picture>

- **The verdict** says in a sentence what most needs you, such as a site that's down, and when the
  last round of checks ran. The panel takes the colour of the worst state.
- **The tiles** count monitors by state:
  - **Operational:** passing.
  - **Suspect:** failing, but not yet enough times in a row to open an incident.
  - **Outage:** in an open incident.
  - **Maintenance:** in a maintenance window. This tile shows only while one is.
  - **Unknown:** not checked yet.

  Select a tile to show only that state on the map; select it again to show everything.

- **Last 60 cycles** has a cell for each minute's round of checks, red where any check failed.
  Hover over a cell, or focus it and use the arrow keys, to see what that round found.

## Open incidents and recoveries

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/control-incidents-dark-1440.webp">
  <img src="../images/control-incidents-light-1440.webp" alt="Two open incidents with running clocks, beside the three most recent recoveries">
</picture>

Each open incident shows why it opened, when, what happened to its alert email, and a running
clock. Beside them are the three most recent recoveries. Select one to open its page, or
**All incidents** for the [Incidents page](incidents.md).

## The map

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/control-map-tools-dark-1440.webp">
  <img src="../images/control-map-tools-light-1440.webp" alt="The map's legend, the providers your nodes run on, and the search and status filter">
</picture>

- **The legend** names each state a node can show. Not integrated or monitored means nothing
  reads that node: no connector, no report and no monitor.
- **Detailed** and **Compact** switch how much each node shows.
- **Providers** has a tile for each platform your nodes run on, with its status page's latest
  word. A tile with something to report opens to show the provider's events and the components
  your nodes use. **Show on map** shows only the nodes it touches.
- **Search** finds projects and nodes by name, kind or platform; **/** jumps to it. Searching for a
  project's name or repository shows the whole project. **Status** shows only monitors in one
  state.

### A project

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/control-project-dark-1440.webp">
  <img src="../images/control-project-light-1440.webp" alt="The Inkwell project on the map: a repository, two deliveries, a runtime, its endpoint in an outage, and two listings">
</picture>

Each project is a frame, read from left to right: where the code lives, how it's built and
deployed, where it runs, and the addresses and listings people reach.

**Its header** shows:

- the project's state, such as 1 outage;
- anything that needs attention without changing that state: a failed deploy, CI failing on the
  main branch, a certificate or domain close to expiring, or a listing behind the latest release;
- **Latest commit**, with a dot for each stage it has passed (CI, deploy, version, first check and
  release); select it to follow that commit;
- the project's name and **History**, which open its [project page](projects.md).

**Its nodes:**

- **Repository:** the main branch's latest commit and its CI. Scheduled workflows and heartbeats
  sit under it.
- **Delivery:** the pipeline that builds and deploys, and its latest run. A failed run marks its
  line with a cross.
- **Runtime:** where the code runs, and the version it's serving. Schedules, bindings and
  heartbeats sit under it. Lines labelled Proxies to, Serves or Writes to show what it depends on.
- **Endpoint:** an address infrared checks, with its response time, its last check, how long it
  has been up or down, and its recent checks as bars. Its domain and certificate sit under it.
  Select it to open the monitor's page.
- **Listing:** a marketplace listing, and whether it carries the latest release.

A small chip on a node shows its platform's status whenever it isn't Operational, with a hollow dot
when the provider's status page can't be read.

A dashed node is the last on its path, and nothing reads it. The line into it is dotted, or grey on
phones. So is the line into:

- an endpoint that isn't checked, or hasn't been checked yet;
- a listing with no version found;
- a listing, or the last node on a path, that its connector has stopped reading;
- a runtime whose latest deploy failed, since nothing new reached it.

Other lines are solid unless they lead into a problem. On phones, they're also grey where nothing from
there on is read.

### Listings

A listing compares its live version with the project's newest GitHub release:

| It shows                           | When                                                                                                                                     |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 1.1.8 live · matches release       | The marketplace has the release.                                                                                                         |
| 1.1.7 live · v1.1.8 publishing     | The run that made the release is still going.                                                                                            |
| 1.1.7 live · v1.1.8 not listed yet | That run has ended. A marketplace can take a few minutes to show a new version, so this lasts up to 30 minutes.                          |
| 1.1.7 live · release is v1.1.8     | 30 minutes have passed, or the step that publishes this listing failed. In orange, until the marketplace has the release or a newer one. |

infrared knows which step publishes a listing only when the topology
[names it](../guides/topology.md#nodes).

## Panels

Selecting any other node opens its panel over the map.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/control-node-dark-960.webp">
  <img src="../images/control-node-light-960.webp" alt="A delivery's panel: its failed run and the step that failed, its commit, a provider incident at the same time, recent deploys and what it runs on">
</picture>

A node's panel shows what its connector last read:

- **This node:** its latest run or version. A failed run shows the step that failed and its error,
  with links to the run and the commit.
- **Commit:** the commit it's on, with its stages.
- **Happening at the same time:** provider incidents during that run.
- **Recent deploys**, open pull requests and their previews, scheduled workflows, deployments,
  bindings and schedules, or data centres, depending on the kind of node.
- **What it runs on:** each platform, and its status.

The foot of the panel says where the information came from and when it was read.

### A commit

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/control-commit-dark-960.webp">
  <img src="../images/control-commit-light-960.webp" alt="A commit's panel: its stages, then what happened to it at each node, from CI to the listings">
</picture>

Selecting a commit, from a project's header or a panel, follows it across the project: whether
it's live, each stage, and what happened at each node, from CI to the first check after its
deploy. The nodes it touched light up on the map. A delivery that hasn't started 5 minutes after
CI finished, or after the commit where there's no CI, counts as skipped: its build filters or
triggers left the commit alone, so it doesn't hold the deploy stage.

### A heartbeat

A heartbeat's panel shows its latest run and any open incident, when it's next due and how long it
has to report, its last runs, and what reports it. See
[reporting](../guides/reporting.md) for setting heartbeats up.
