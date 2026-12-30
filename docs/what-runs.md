# What runs in your account

infrared runs entirely in your own Cloudflare account. It's two Workers, a D1 database and Workers KV, set up and deployed by [the infrared command](reference/cli.md). There's no infrared
service in between: nothing about your install is sent to the project.

## The parts

- **The dashboard Worker** serves the dashboard and its API, and runs infrared's schedules: the
  monitoring cycle every minute, provider status every 5 minutes, and the GitHub and Cloudflare reads
  every 15. It sits behind Cloudflare Access, so only the people your Access policy allows can open
  it.
- **D1** holds the history: checks, incidents, emails, and what the connectors read.
- **The status Worker** serves the optional public status page, from a snapshot the cycle writes to
  KV. It never reads the database.
- **The topology** (`topology.yml`, in your install's repository) says what to watch: your projects,
  what each one runs on, and the URLs to check. It's checked when you build, and the Worker
  bundles the result, so changing what's watched is a commit and a deploy.

## Every minute

Each minute, one cycle:

1. Checks every enabled monitor at once: one `GET` to its URL, with a timeout (10 seconds by
   default), at most two redirects, and a check of the status and, if you ask, the content.
2. Moves each monitor's state. With the default policy, one failure makes a monitor **suspect**,
   and the second in a row opens an **incident**. Two passes in a row close it.
3. Writes the results, any incident changes and the emails to send in one batch, so a retried cycle
   never counts a failure twice or opens a second incident.
4. Emails your recipients through Resend: one email when an incident opens and one when it recovers.
5. Writes the status page's snapshot, if you have one, and pings your watchdog, if you've set one.

A cycle that goes wrong is retried once. A switch you control, `MONITORING_ENABLED`, stops every
cycle before it does anything.

Each monitor can set its own policy: 1 to 10 failures in a row to open an incident, and 1 to 10
passes to recover it. Planned work goes in a **maintenance window**, scheduled from the Incidents
page or a monitor's page: checks keep running, but nothing opens an incident or sends an alert, and
the time doesn't count against availability.

## Context around a check

Checks are what open incidents. Everything else infrared reads is context, shown on the map and
beside an incident, so you can see what changed around a failure:

- **Connectors** read GitHub (commits, CI, deploys and pull request previews), Cloudflare (Worker
  deployments), your domains' DNS and registration, certificates and marketplace listings. Each is
  optional. See [connectors](connectors/README.md).
- **Provider status**: the public status pages of Cloudflare, GitHub, Resend and the platforms your
  topology names, read every 5 minutes.
- **Reports**: anything else can send a signed report of its runs and versions. See
  [reporting](guides/reporting.md).

The one exception is **heartbeats**: scheduled jobs you expect to hear from, such as a nightly
import. A run that doesn't report in time opens that heartbeat's incident.

Domain and certificate warnings arrive by email too, before a domain lapses or a certificate
expires, but they don't open incidents.

## When infrared itself stops

infrared can't email you about its own outage, so two things watch it from outside:

- **The watchdog**: an outside heartbeat service that each cycle pings. If the pings stop, the
  service alerts you. See [the watchdog](guides/running.md#watchdog).
- **The System page** shows whether cycles are running on schedule, and flags a cycle where every
  monitor failed the same way at once, which usually means the problem is on infrared's side.

Where each part lives in the code is in [contributing](../CONTRIBUTING.md#where-the-code-lives).
