# Topology configuration

The topology describes each project's repository, delivery pipeline, runtime and public
endpoints, and the monitors that check those endpoints. It's the one source for both the map and
what infrared checks. Every field, with its limits and defaults, is in the
[topology reference](../reference/topology.md).

The [topology builder](https://infrared.harrisonjennings.au/builder/) makes one with a form, draws
it on the map as the dashboard will, checks it with infrared's own compiler as you go, and lists the
access its connectors need. It also checks a file you open or paste, and its YAML can be edited
there, line by line. The form changes the file in place, so its comments and order stay. It keeps
the draft in your browser and sends nothing anywhere. Icons are named by file only: put the files in
`icons/` yourself.

## The file

An install's topology is `topology.yml`, at the root of its repository. `npx infrared build`
validates it and compiles it to JSON in `.infrared/`, which the Worker bundles, so no YAML is parsed
during a monitoring cycle. Commit the YAML; the compiled JSON is rewritten by every build. A
topology that doesn't compile stops the build, with the field and why.

The compiled topology has a `hash` (SHA-256 of its canonical JSON), shown on the System page. It
changes only when the topology's content changes, not its key order or formatting.

## Format

```yaml
version: 1

safety: # optional
  maxEnabledMonitors: 12

alertEmail: # optional; see Alert email times
  timeZone: Australia/Melbourne

providers: # optional; see Provider status
  cloudflare:
    locations: [SYD, MEL]

cloudflare: # optional; see Sources
  workersDev: example

privacy: full # optional; see Sources

projects:
  - id: example-site
    label: Example site
    repository: example-org/example-site
    icon: /icons/example-site.svg # optional
    nodes: [...]
    edges: [...]

monitors: [...]
```

IDs are lowercase kebab-case, up to 48 characters. Project IDs, node IDs and monitor IDs must each
be unique. Node IDs are unique across the whole topology, not only within a project.

### Nodes

| Kind         | Required fields                                                                                                                                     | Represents                  |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| `repository` | `id`, `label`, optional `source` and `tool`                                                                                                         | A source repository         |
| `delivery`   | `id`, `label`, `pipeline` (`workers-builds`, `github-actions`, `dataform`, `vercel`, `netlify`, `other`), optional `source`, `schedules` and `tool` | A build and deployment path |
| `runtime`    | `id`, `label`, `platform` (`cloudflare-workers`, `google-cloud-run`, `bigquery`, `vercel`, `netlify`, `other`), optional `source` and `tool`        | Where code runs             |
| `endpoint`   | `id`, `label`, optional `monitor`                                                                                                                   | A public URL                |
| `listing`    | `id`, `label`, `marketplace` (`vscode-marketplace`, `open-vsx`, `npm`), `extension` or `package`, optional `step`                                   | A published package         |

An endpoint's `monitor` names the monitor whose runtime state the endpoint displays.

Each node shows four things: its **kind** (Repository, Delivery, Runtime, Endpoint or Listing), its
**platform**, its **name** and its **status**. The platform comes from `pipeline` or `platform`, so
the dashboard can show the product's name and logo (GitHub, Workers Builds, GitHub Actions,
Dataform, Cloudflare Workers, Google Cloud Run, BigQuery, Vercel, Netlify). The name is the node's `label`, and it should describe the
specific thing rather than repeat the product:

- **Repository:** the repository's name.
- **Delivery:** the workflow or trigger it runs, named for what it does, such as `Deploy`,
  `Build previews` or `Publish to npm`. GitHub workflows have names of their own; Workers Builds
  triggers don't, so name them for what they deploy, such as `Deploy main`.
- **Runtime:** the Worker's or service's name.
- **Endpoint:** the hostname.
- **Listing:** the extension or package as its marketplace shows it, such as `acme.notes`,
  `acme/notes` or `@acme/cli`.

#### Pipelines and platforms infrared has no name for

A pipeline or platform infrared doesn't know, such as GitLab CI, Jenkins or Fly.io, is written as
`other` with a **tool**: the name the map shows and, optionally, a mark beside it. A repository
hosted somewhere other than GitHub takes a tool too:

```yaml
- id: stock-api-repo
  kind: repository
  label: stock-api
  tool: { name: GitLab, mark: gitlab }
- id: stock-api-deploy
  kind: delivery
  label: Deploy
  pipeline: other
  tool: { name: GitLab CI, mark: gitlab }
- id: stock-api-runtime
  kind: runtime
  label: stock-api
  platform: other
  tool: { name: Fly.io, mark: fly }
```

The marks are `bitbucket`, `buildkite`, `circleci`, `digitalocean`, `docker`, `fly`, `gitlab`,
`hetzner`, `netlify`, `railway`, `render`, `supabase` and `vercel`, from
[Simple Icons](https://simpleicons.org); `server`, a plain one, is used when `mark` is left out. A
tool has no default provider components, so list them in `providers` where its status page is one
infrared reads (see [Provider status](#provider-status)). GitHub can't read a repository or pipeline on another
tool, so the compiler refuses a GitHub source there: [report it](#reporters) instead. Commit links
go to GitHub only while the project's repository is on GitHub.

A listing on the VS Code Marketplace or Open VSX names its `extension`: publisher (or namespace)
and name, as in `acme.notes`. A listing on `npm` names its `package`, with its scope if it has one,
as in `@acme/cli`. The listings connector reads its live version from the marketplace's public API,
with no credentials, and compares it with the project's newest GitHub release. Each extension or
package is listed once per marketplace, and every listing needs a delivery that `publishes` it.
Like an endpoint, a listing never carries a provider chip.

```yaml
- id: notes-release
  kind: delivery
  label: Release
  pipeline: github-actions
  source: { connector: github, workflow: release.yml }
- id: notes-vscode
  kind: listing
  label: acme.notes
  marketplace: vscode-marketplace
  extension: acme.notes
- id: notes-cli
  kind: listing
  label: "@acme/notes-cli"
  marketplace: npm
  package: "@acme/notes-cli"
  step: Publish to npm
```

`step` is optional. It names what publishes the listing in its delivery's run: the job when the run
has several jobs, otherwise the step. Write it exactly as the run shows it. When that step fails,
the listing says it's behind straight away. Without it, infrared can't tell which listing a failed
run was publishing, so the listing waits [30 minutes](../using/control-room.md#listings) first.

The status comes from checks, connectors and reports, never from the YAML. A node that nothing reads
shows "Not integrated", or "Not monitored" when it's the last node on its path and isn't a delivery.

### Sources

A repository or delivery node's `source` names the connector that reads it and what to watch,
never how to read a response. The GitHub connector reads them through a read-only GitHub App
([its page](../connectors/github.md) sets it up):

```yaml
- id: example-site-repo
  kind: repository
  label: example-site
  source: { connector: github } # the project's repository
- id: example-site-build
  kind: delivery
  label: Deploy main
  pipeline: workers-builds
  source: { connector: github, worker: example-site } # as in "Workers Builds: example-site"
- id: example-api-deploy
  kind: delivery
  label: Deploy
  pipeline: github-actions
  source: { connector: github, workflow: deploy.yml } # a file in .github/workflows
- id: example-shop-build
  kind: delivery
  label: Deploy main
  pipeline: vercel
  source: { connector: github } # Vercel's builds, as it reports them to GitHub
```

- **A repository node** reads the project's `repository`: CI, post-deploy checks such as a
  "Deployed version" workflow, scheduled workflows, and open pull requests with their CI and
  previews (see [How workflows are classified](#how-workflows-are-classified)). It may name
  workflows to treat as checks or to ignore, and a project reads its repository from one node.
- **A Workers Builds delivery** names its Worker, as Workers Builds names its check runs. Production
  builds are its deploys; preview builds give pull requests their previews.
- **A GitHub Actions delivery** names its workflow file. Its runs are its deploys, with their steps,
  and for a failure, where it failed and up to three error lines.
- **A Vercel delivery** reads what Vercel reports to GitHub: builds as they run, production deploys,
  failures and preview addresses ([Vercel](../connectors/vercel.md) sets it up). With more than one
  Vercel project in the repository, each names its `project`.
- **A Netlify delivery** has no connector that reads it yet: [report it](#reporters), or leave out
  its source. It still shows its platform's status.

A Worker, workflow or Vercel project belongs to one delivery. The compiler refuses a source that doesn't match its
node, such as a worker on a GitHub Actions delivery.

### Reporters

Where no connector can read a node, something outside infrared can report to it instead, such as a
CI job or a deploy script. Each **reporter** is named once, and a repository, delivery or runtime
node it writes names it as its source:

```yaml
reporters:
  - id: ci-box # its reports go to /hooks/events/ci-box
    label: GitLab CI
    dailyCap: 1000 # optional; 1,000 by default, up to 10,000

projects:
  - id: stock-api
    nodes:
      - id: stock-api-deploy
        kind: delivery
        label: Deploy
        pipeline: other
        tool: { name: GitLab CI, mark: gitlab }
        source: { connector: report, reporter: ci-box }
```

A reporter writes runs to the repository and delivery nodes whose source names it, and versions to
such runtime nodes; nothing else. Its key is the Worker secret `REPORT_KEY_` and its ID in capitals
with `_` for `-` (here `REPORT_KEY_CI_BOX`), never the topology. Until that's set, the reporter
doesn't exist. Up to 20 reporters. A reported node's platform reads "· reported", such as
"GitLab CI · reported", and its panel shows what was reported, from the reporter. The System page's
Sources tab lists each reporter under **Report it yourself**: whether its key is set, the nodes it writes, its
last report, today's accepted and refused reports, and a snippet to copy. [Reporting](reporting.md)
covers signing, what a report can say and the limits.

#### How workflows are classified

Each GitHub Actions workflow in a repository is sorted automatically, so most repositories need
nothing more than `source: { connector: github }`:

| Kind              | Which workflows                                                                          | On the map                                                                       |
| ----------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Deploy            | The `workflow` a GitHub Actions delivery names                                           | That delivery's line: its newest deploy                                          |
| CI                | Started by a push, a pull request, a merge queue, or by hand when it has no schedule     | The repository's line: CI on the default branch's newest commit                  |
| Post-deploy check | Started by another run, a check or a deployment (`workflow_run`, `deployment_status`, …) | Shows the repository as failing when its latest run on the default branch failed |
| Scheduled         | Started on a schedule, and its runs by hand on the default branch                        | Beneath the repository: its latest result, or missed. Not on the line            |

A post-deploy check runs on the default branch's newest commit whatever it checked, so it counts
only once it's linked to the commit and branch of the GitHub Deployment it records; checks run for
previews never affect the repository's line. Passing and running checks leave the line to CI.

A scheduled workflow run by hand on the default branch, or a scheduled run re-run, is its latest
result once it passes or fails, so a fixed failure clears when it's run again. It never counts as
CI, and never towards how often the schedule runs: a schedule that stops is still missed, and its
panel shows the run by hand beside the miss. Runs by hand on other branches stay CI, and fork runs
never count. Runs are matched by workflow name, and a workflow counts as scheduled once its schedule
has run, so a run by hand before then is CI.

When the automatic sorting doesn't fit a repository, its node can name workflow files:

```yaml
- id: example-site-repo
  kind: repository
  label: example-site
  source:
    connector: github
    checks: [smoke-test.yml] # always a post-deploy check, with its own commit and branch
    ignore: [link-check.yml] # never counted on this node, as CI or as a check
```

- **`checks`** is for a check that doesn't record a GitHub Deployment, or that starts on a push and
  waits for the deploy. Its own commit and branch are used, unless a deployment it records names
  others.
- **`ignore`** is for workflows that say nothing about the repository's health, such as a bot's. Its
  runs aren't kept, and any already stored are removed when next seen.

A workflow can't be both a check and ignored, or a delivery's and either; `checks` and `ignore`
belong on the repository node, not a delivery.

- **A delivery that rebuilds without a new commit**, such as through a Workers Builds deploy hook
  called on a schedule, can say so with `rebuilds: true`. Those rebuilds leave no record on GitHub,
  so without it a runtime's deployment from one reads "No GitHub record"; with it, it reads as that
  delivery's rebuild of the newest commit on its branch.
- **A Cloudflare Workers runtime** names its Worker for the Cloudflare connector:
  `source: { connector: cloudflare, worker: example-site }`. It reads the Worker's deployments,
  resource bindings and cron schedules, never its code or secrets
  ([its page](../connectors/cloudflare.md) sets up its token). The bindings and cron
  triggers hang beneath the runtime on the map, as a repository's scheduled workflows hang beneath
  it; none of them need declaring. A Worker belongs to one
  runtime, and any runtime that names one needs `cloudflare.accountId`.

`cloudflare.accountId` is the account the Cloudflare connector reads: an identifier, not a
credential. `cloudflare.workersDev` is the account's `workers.dev` subdomain. A preview's address is the one
its repository records in a GitHub Deployment; when it records none, it's worked out from the
build's branch alias as `https://{alias}-{worker}.{workersDev}.workers.dev/`, or without the
subdomain, a link to the build.

`privacy: minimal` keeps no commit messages or error lines; `full`, the default, keeps them,
length-capped. Either way, what connectors read is kept 90 days and never reaches the public status
page.

### Provider status

Repository, delivery and runtime nodes also show what the providers they run on report on their
public status pages, as a chip beside the node's own status. It's context only: it never changes a
node's, endpoint's or project's state. Each node depends on these components by default:

| Node                                | Provider     | Components                                                               |
| ----------------------------------- | ------------ | ------------------------------------------------------------------------ |
| `repository`                        | GitHub       | Git Operations, Pull Requests                                            |
| `delivery` with `workers-builds`    | Cloudflare   | Workers Builds                                                           |
|                                     | GitHub       | Webhooks, Git Operations                                                 |
| `delivery` with `github-actions`    | GitHub       | Actions                                                                  |
| `runtime` with `cloudflare-workers` | Cloudflare   | Workers, Workers Assets, D1, Workers KV                                  |
| `runtime` with `google-cloud-run`   | Google Cloud | Cloud Run, in any region                                                 |
| `delivery` with `dataform`          | Google Cloud | Dataform, in any region                                                  |
| `runtime` with `bigquery`           | Google Cloud | Google BigQuery, in any region                                           |
| `delivery` with `vercel`            | Vercel       | Builds, Git Integrations, Deploy Hooks                                   |
|                                     | GitHub       | Webhooks                                                                 |
| `runtime` with `vercel`             | Vercel       | Functions, Routing Middleware, DNS, Firewall                             |
| `delivery` with `netlify`           | Netlify      | Build Pipeline                                                           |
|                                     | GitHub       | Webhooks                                                                 |
| `runtime` with `netlify`            | Netlify      | Standard Edge Network, Origin Servers, Netlify Functions, Edge Functions |

A node's `providers` replaces its defaults. Name components exactly as the provider's status page
spells them; one it doesn't list reads Unknown. For Google Cloud, components are products, and
`regions` limits incidents to those regions (global incidents always apply). An empty list shows
no provider status. No kind of node depends on npm by default: a node that does, such as a delivery
that publishes packages, names it, with components such as `Package publishing`.

```yaml
- id: example-worker
  kind: runtime
  label: example-worker
  platform: cloudflare-workers
  providers:
    - provider: cloudflare # cloudflare, github, resend, vercel, netlify, google-cloud, npm, or one declared below
      components: [Workers, Queues]

- id: example-cloud-run
  kind: runtime
  label: Example on Cloud Run
  platform: google-cloud-run
  providers:
    - provider: google-cloud
      components: [Cloud Run]
      regions: [australia-southeast2]
```

A top-level `providers` block names the Cloudflare and Vercel data centres to show in runtime
nodes' details, by their codes: three letters for Cloudflare, three letters and a digit for Vercel.
None are shown by default. Naming Vercel's has its feed read even when no node runs on Vercel.

```yaml
providers:
  cloudflare:
    locations: [SYD, MEL, BNE]
  vercel:
    locations: [SYD1]
```

The same block can declare other providers that publish an Atlassian Statuspage feed, as many
status pages do. Give each an ID, the name to show and its status page's address: HTTPS and a host
name only. infrared reads `<address>/api/v2/summary.json` every 5 minutes with the other feeds, and
nodes can then depend on its components by ID. `groups` limits which Statuspage groups count as the
provider's services; without it, every component does.

```yaml
providers:
  fly:
    name: Fly.io
    statuspage: https://status.flyio.net
```

Two limits of a declared feed:

- Some status pages publish a Statuspage-style feed without being Statuspage. Fly.io's and
  Supabase's are incident.io pages: their feed lists components without their groups and names no
  components on incidents or maintenance, so services' states show but their incidents don't.
- A component name the feed repeats in several groups, such as each of Render's regions, reads as
  the last one listed.

The compiler refuses a built-in provider's ID with another status page, an address that isn't a
public host name over HTTPS (no path, port, credentials, IP address or `localhost`), two providers
on the same status page, and more than 10 declared providers, since each adds a request to every
read. A provider declared with its built-in status page, such as `npm` declared before infrared
built it in, is read as the built-in provider, and the build warns that its entry can be removed.
Cloudflare, GitHub and Resend are always read, because infrared itself depends on them; Vercel,
Netlify, Google Cloud and npm are read only when a node depends on them, or for Vercel, when the
topology names its data centres.

### Project icons

A project may also set `icon`, the path of its site's icon, such as `/icons/example-site.svg`. Put
the file in the install's `icons/` folder; infrared serves it from its own origin and the dashboard
shows it on the project's endpoints. Copying the icon in, rather than linking to the live site,
keeps the dashboard from depending on other sites and stops browser privacy tools blocking it.

The compiler checks that each icon:

- is an SVG, PNG or WebP file directly inside `icons/`, named in lowercase kebab-case;
- exists and is no larger than 32 KB;
- if it's an SVG, contains no script, event handler, `foreignObject`, stylesheet import or link to
  another resource, because it's served from infrared's own origin.

Everything in `/icons` is also served with a Content-Security-Policy that blocks script and outside
requests, in case an icon is opened directly.

### Edges

| Relationship      | Connects                      |
| ----------------- | ----------------------------- |
| `deploys-through` | repository → delivery         |
| `deploys`         | delivery → runtime            |
| `serves`          | runtime → endpoint            |
| `proxies-to`      | runtime → runtime             |
| `publishes`       | delivery → listing            |
| `writes-to`       | delivery or runtime → runtime |

`writes-to` is for data rather than code: a delivery that writes it, such as Dataform writing
reporting tables in BigQuery, or a runtime writing to its database.

Edges can connect nodes in different projects, so projects can share a node.

### Heartbeats

A **heartbeat** is a scheduled job infrared expects to hear from, such as a nightly import: its
reporter reports each run (see [the report API](../reference/report-api.md#reports)), and a run
that doesn't report `passed` in time is missed.

```yaml
heartbeats:
  - id: session-cleanup # unique among heartbeats and monitors
    label: Session cleanup
    project: atlas
    on: atlas-site-worker # the node it hangs beneath: a repository, delivery or runtime
    reporter: atlas-worker # a reporter in reporters
    cron: "17 3 * * *" # or every: 6h
    timezone: Australia/Melbourne # optional, for cron; UTC when left out
    grace: 15m # optional
    incidentPolicy: { failuresToOpen: 1, successesToRecover: 1 } # optional; these are the defaults
```

- **When it's due.** Either a five-field `cron` (numbers, ranges, steps, lists and stars; no names
  such as `MON`) in `timezone`, or `every`, such as `30m`, `6h` or `1d`, counted from its last pass.
  Runs are due from every 5 minutes to every 7 days. A cron time a clock change skips is due an hour
  on, and a repeated one the first time round.
- **Grace** is how long after it's due a run may take to report `passed` and still be on time:
  15 minutes by default, or half the shortest gap between runs when that's less. It must be shorter
  than that gap.
- **How a run is judged**, once a minute by the monitoring cycle:
  - **on time**: `passed` arrived within the grace;
  - **late**: `passed` arrived after the grace, before the next run was due;
  - **missed**: nothing arrived within the grace, or it started and didn't finish in time (it can
    still report late);
  - **failed**: `failed` arrived;
  - **running**: `started` arrived, and the grace hasn't passed.
- **Before its first report** a heartbeat is "Not reported yet" and never missed, so it can be
  declared before the job reports.
- Up to 50 heartbeats. They don't count towards the monitor limit, which comes from HTTP timing.

A missed or failed run opens the heartbeat's own **incident**, with the usual opening email, once
`incidentPolicy.failuresToOpen` runs in a row have missed or failed (1 by default); the next pass
recovers it, with its recovery email. A missed run's email says when it was due, the last run that
passed and the last deploy of the node it hangs beneath; a failed run's gives its error lines.
Maintenance windows can cover heartbeats as they cover monitors (the form lists them under their
project): a run due or judged in one opens nothing. A heartbeat's incident never counts against any monitor's
availability, and heartbeats stay off the public status page.

On the Control Room a heartbeat hangs beneath the node it's `on`. Where the Cloudflare connector
reads a cron trigger with the same expression on that Worker (and the heartbeat sets no `timezone`,
since cron triggers run in UTC), the two are one row; otherwise it's a row of its own. A
heart shows the latest time it was due: "Reported 03:17 · 1.4 s", "Late", "Missed 03:17", "Failed
03:17", "Started 2 min ago" (the only heart that beats) or, as an outline, "Not reported yet". The
interface says what infrared heard, never that the job ran, since it only sees reports. While the
latest is missed or failed, its project's header says so ("Consent retention missed · due 2 h ago"),
and a project whose monitors all pass reads **Needs attention**: never an outage, since nothing
people reach is down. Its row and that item open its panel (`?heartbeat=<id>`, also listed in its
node's panel): its schedule, when it's next due, its history over the last 14 times it was due and
who reports it. The Control Room's headline names a missed or failed heartbeat after any outage
("Consent retention didn't report.").

A heartbeat's incident page shows its history where a monitor's shows checks: when it was due, when
the incident opened and why ("Nothing reported in 15 min"), its last report before then, whether
its reporter is still sending reports (never what they said), what it runs on, and each of the last
14 times it was due, a failure with its error lines. "Where to look" links to its Worker's logs and
cron triggers, its builds and its commits, and lists deploys and provider events on what it runs on.
The Monitors page lists heartbeats below the monitors: each one's latest state, how often it
reported and was on time in the last 14 days, its schedule and its last report. A heartbeat's panel
opens over whichever page it's chosen on.

Its project's page counts how often its heartbeats were on time, and its history lists each
heartbeat incident and each time one missed or failed without opening an incident, under a
Heartbeats filter. A heartbeat that didn't report never counts as time down. The printable summary
and the export give each heartbeat's times on time ("6 of 7"), late, missed and failed over the
range, apart from availability.

### Domains

**Domains** lists the registered names whose DNS and registration infrared reads, so a lapsing
registration, a name-server change or broken DNSSEC shows before a monitor fails.

```yaml
domains:
  - name: example.com.au # the registered name, in lower case
    renews: 2028-11-05 # optional: only for a registry that publishes no expiry date, such as .au
```

- **Its hosts** are the enabled monitors' hosts on it (the name itself or any subdomain), worked out
  when the topology compiles. A domain with none is still read.
- **DNS**, at most every 6 hours, from Cloudflare's public resolver over DNS over HTTPS
  (`cloudflare-dns.com`), which validates DNSSEC:
  - its **name servers** (NS records). A change is kept for 90 days. The first read records none;
  - **DNSSEC**: signed and validating, not signed, or broken (answers fail validation, but the same
    question answers without it);
  - whether each **host resolves** (an A or AAAA record, through any CNAME).
- **Registration**, daily, from the registry's RDAP server, which IANA's bootstrap file
  (`data.iana.org`) names for the top-level domain: the **expiry** the registry publishes, the
  **registrar** and the **status codes** (such as `client hold`). Contacts are never kept. Where
  the registry publishes no expiry, `renews` is shown instead, marked as declared; a published one
  wins.
- A read that fails keeps the last answers and is tried again after an hour. A domain or host added
  to the topology is read at the next provider read (within 5 minutes).
- Up to 20 domains, each listed once and none inside another listed one; `renews` must be a real
  date.

Everything read is public: the domain names go to Cloudflare's resolver, IANA and the registries.
The Monitors page's **Domains** section shows each domain's name servers (with when they were first read
or last changed), DNSSEC, its hosts, when it renews and where that date came from, its registrar and
status codes, and when DNS and registration were last read ("DNS not read since 3 Dec" once two
reads are missed). A read that fails is tried again within the hour, and the last answer stands
meanwhile, so a registry turning one request away (such as an HTTP 429) is a note under that read
rather than a warning.

A domain **needs attention** when it expires within 30 days (or has expired), when its name servers
changed in the last 7 days, or when its DNSSEC is broken. Each warning shows in amber in its
project's header ("example.com renews in 9 d") and as a row beneath every enabled endpoint on it,
on the map and on phones; both open the endpoint's monitor page. They never change a project's
state or open an incident: a lapsed domain or broken DNS already fails its monitors. Each sends a
**notice email** to the alert recipients, once: 30 and 7 days before expiry, and on each
name-server change or DNSSEC break. Each monitor
on a listed domain has a **Domain** card on its page, with its warnings beside its state, and an
open incident that failed without a response says what DNS last said about it.

#### Certificates

Certificates need no configuration: each enabled monitor's HTTPS host is read once a day, listed
domain or not, from Certificate Transparency logs through SSLMate's Cert Spotter API
(`api.certspotter.com`). infrared keeps the unexpired certificate covering the host (by its name or
a wildcard) that expires last: its dates, issuer and names. An IP address has no public
certificate, so it isn't read. CT shows what was **issued**, not what the site **serves**; on
Cloudflare the two are the same, and an expired certificate fails the monitor either way.

A certificate's **renewal is overdue** once it expires within 14 days, or a third of its lifetime
if that's shorter, and no newer one has been issued; it stays overdue once expired. Like a domain's
warnings, it shows in amber in its project's header ("www.example.com certificate expires in 9 d")
and as a row beneath every enabled endpoint on the host, and never changes a state. It sends a
notice email when renewal becomes overdue, and one more 3 days before expiry. Each monitor
on an HTTPS host has a **Certificate** card on its page. The hosts go to Cert Spotter: they're
public anyway, since every public certificate is logged.

### Schedules

A delivery can declare its scheduled jobs, which hang beneath it on the map and are listed in its
panel. Nothing checks that it ran: say so where a connector can't read it, as for Dataform,
whose releases and workflows run in Google Cloud. Each schedule has a `name`, a five-field `cron`
and optionally an IANA `timezone` (UTC when left out); a plain daily time reads "Daily 09:00 ·
Melbourne". No connector reads Dataform yet, so a Dataform delivery names no `source`.

```yaml
- id: analytics-dataform
  kind: delivery
  label: Production release
  pipeline: dataform
  schedules:
    - { name: Compile main, cron: "0 9 * * *", timezone: Australia/Melbourne }
    - { name: Run workflow, cron: "0 10 * * *", timezone: Australia/Melbourne }
```

### Monitors

| Field             | Default    | Rules                                                             |
| ----------------- | ---------- | ----------------------------------------------------------------- |
| `id`              | (required) | Unique monitor ID                                                 |
| `label`           | (required) | Display name                                                      |
| `project`         | (required) | An existing project ID                                            |
| `url`             | (required) | HTTPS, in normalised form, with no credentials, query or fragment |
| `assertion`       | `status`   | See below                                                         |
| `enabled`         | `true`     | Disabled monitors are kept in the topology but never checked      |
| `method`          | `GET`      | `GET` only                                                        |
| `intervalSeconds` | `60`       | One-minute checks only                                            |
| `timeoutMs`       | `10000`    | 1,000 to 10,000                                                   |
| `incidentPolicy`  | `2` / `2`  | `failuresToOpen` and `successesToRecover`, integers from 1 to 10  |
| `public`          | none       | Puts the monitor on the public status page; see below             |

Each monitor must be attached to exactly one endpoint node in its own project.

### The public status page

Nothing is public by default. A top-level `statusPage` block turns the page on, and each monitor
with a `public` block appears on it, in topology order:

```yaml
statusPage:
  title: example.com # shown in the header
  link: https://www.example.com/ # optional: where the title links
  icon: /icons/example-site.svg # optional: a file in icons/
  timeZone: Australia/Sydney # times without the visitor's own; default UTC
  profiles: # optional, up to 4: github or linkedin
    - { platform: github, url: https://github.com/example-org }

monitors:
  - id: example-site-home
    # ...
    public: { name: Website, group: example.com, link: https://www.example.com/ }
```

- `name` is what visitors see. The monitored URL is never shown, so a health-check endpoint can be
  listed under a friendly name.
- `group` gathers services under one heading. A group sits where its first service is listed. A
  service without one stands alone in its own card.
- `link` is optional; with it, the name links there. Use the site's home page, not the URL being
  checked.
- The service shows its project's icon.

The page also shows each listed service's incidents with their written updates (never internal
notes), and maintenance windows that cover it.

### Assertions

Each monitor has one assertion. It decides whether a response counts as a success.

**`status`** is the default when a monitor sets no assertion. It passes on any 2xx status, after
following redirects, and never reads the body. It catches a site that's down, erroring or
redirecting somewhere broken, but not one that answers 200 with the wrong page:

```yaml
assertion:
  type: status # or leave assertion out
```

A content check (`html` or `exact`) also catches a page that answers 200 but isn't the right one,
such as a parked domain, a hosting provider's placeholder or an error page served as 200. It costs
reading up to `maxBytes` of the body and a value that changes when the page is redesigned.

**`html`** checks the page's structure rather than its exact text. It passes when the status is
2xx and the first element matching `selector`, within the first `maxBytes` of the body, has the
expected value:

```yaml
assertion:
  type: html
  selector: 'link[rel="canonical"]' # any selector the Workers HTMLRewriter supports
  attribute: href # optional: omit to compare the element's text
  equals: https://www.example.com/ # or endsWith: ...
  maxBytes: 32768
```

- Set exactly one of `equals` or `endsWith`.
- With `attribute`, the attribute's value is compared. Attribute order, quoting and whitespace in
  the markup do not matter.
- Without `attribute`, the element's text is compared after trimming and collapsing runs of
  whitespace to single spaces. The element must close within `maxBytes`.
- Only the first matching element is compared.
- Values are compared as written in the HTML source; character references such as `&amp;` are not
  decoded.

**`exact`** suits plain-text health endpoints. It passes when the status equals `expectedStatus`
and the whole body equals `value`. A body longer than `maxBytes` fails.

`maxBytes` (1 to 65,536) caps how much of the response is read. The rest is never downloaded, and
response bodies are never stored.

## Validation

The schema enforces structure, types, allowed values and numeric limits, and rejects unknown
properties (so credentials or headers cannot be added as fields). The compiler then enforces:

- unique project, node and monitor IDs, and no duplicate edges;
- edges that reference existing nodes, never loop to themselves and connect compatible node kinds;
- monitors that reference existing projects and are attached to exactly one endpoint in that project;
- HTTPS URLs without credentials, query strings or fragments, written in normalised form;
- exactly one of `equals` or `endsWith` on `html` assertions, and expected values no larger than
  `maxBytes`; a `status` assertion takes no other settings;
- no values that look like credentials (API tokens, private keys, bearer tokens, JWTs);
- no more enabled monitors than the limit;
- for the status page: HTTPS links and profiles, a known IANA time zone, a `statusPage` whenever a
  monitor is public, only enabled monitors public, and no public name used twice in one group.

### Monitor limit

At most 24 monitors may be enabled: the most a cycle can check and still finish inside its minute
if every check times out. A cycle checks six monitors at a time, and each check takes at most 10
seconds, so 24 monitors take at most 40 seconds. `safety.maxEnabledMonitors` can lower the limit.
See [cost and usage](../costs.md).

### Alert email cap

By default, at most 100 alert emails are sent per UTC day across all recipients, Resend's Free daily
limit. `safety.dailyAlertEmailCap` sets another cap, from 1 to 1,000: lower if the Resend account
sends other email too, higher on a paid Resend plan. Emails beyond the cap are recorded as
suppressed.

### Alert email times

Alert and notice emails give times in `alertEmail.timeZone`, an IANA time zone such as
`Australia/Melbourne`, with UTC beside each one. Without it, or if the Workers runtime doesn't know
the zone, they're in UTC. The status page's `timeZone` is separate: it doesn't change the emails,
and it falls back to UTC the same way.

```yaml
alertEmail:
  timeZone: Australia/Melbourne
```

## Choosing an assertion

An assertion should still pass after an ordinary content change and fail when the page is replaced,
such as by an error page. Pick something generated and structural near the start of the document,
well inside `maxBytes`, not marketing copy:

- a canonical link, which is generated from the site's URL and unique to the host;
- a title template's fixed suffix, which every page shares;
- for a health endpoint, an exact status and body such as `200` and `ok`.

Cloudflare error pages contain none of these, so a 5xx response or a replaced page fails the check.
Because the HTML checks read structure, formatting changes (attribute order, quoting, whitespace)
don't cause false failures. Removing the canonical link or changing the title template would, and
the failure reason points straight at the changed markup.

To choose one:

1. Fetch the page once by hand and find such an element. Avoid visible marketing copy.
2. Check the value is unique to that site, not just present on it.
3. Set it in `topology.yml`, and check it with **Check again now** on the monitor's page after the deploy.
