# infrared documentation

infrared is open-source stack monitoring, in your own Cloudflare account. It follows each deploy from
commit to live, watches scheduled jobs, domains and certificates, and checks your sites every
minute, all on one live map. When something breaks, it emails you, and an optional public status
page says so.

## Start

- [Installing infrared](install.md): from nothing to a running install, in about an hour.
- [Installing with a coding agent](install-with-an-agent.md): the same install, with an agent
  doing the files and commands.
- [What runs in your account](what-runs.md): the Workers and storage, and what happens each minute.
- [Cost and usage](costs.md): what you'll pay, and what it uses of Cloudflare's Workers Paid plan.
- [Questions](faq.md): cost, what it can check, who can see it, and what it sends anywhere.

## Using infrared

- [Getting around](using/dashboard.md): the pages, the header, banners and panels.
- [The Control Room](using/control-room.md): how everything is now, and the map of your projects.
- [Projects](using/projects.md): each project's figures, activity and history.
- [Monitors](using/monitors.md): each monitor's checks and response times, heartbeats, domains,
  and the printable summary.
- [Incidents](using/incidents.md): what failed, what changed around it, and where to look; updates
  and internal notes.
- [Maintenance windows](using/maintenance.md): planned work that opens no incidents and sends no
  alerts.
- [The System page](using/system.md): infrared's own health, what it reads, its alerts and its
  usage.
- [The public status page](using/status-page.md): what your users see.

## Guides

- [Topology configuration](guides/topology.md): what to watch, and how it connects.
- [Reporting runs, versions and heartbeats](guides/reporting.md): for what no connector reads.
- [The public status page](guides/status-page.md)
- [Running infrared](guides/running.md): the kill switch, the watchdog, rollback, the failure drill
  and infrared's own health.
- [Troubleshooting](guides/troubleshooting.md): what to check when something isn't working.
- [Updating](guides/updating.md) and [removing infrared](guides/removing.md)

## Connectors

[Connectors](connectors/README.md) read GitHub, Cloudflare, domains, certificates and marketplace
listings. Alert email has its own page there.

## Reference

- [Topology](reference/topology.md): every field of `topology.yml`.
- [infrared.jsonc](reference/infrared-jsonc.md): every field of an install's settings.
- [The infrared command](reference/cli.md)
- [The report API](reference/report-api.md): a report's signature, fields and answers.
- [Limits](reference/limits.md): every fixed limit, and how long history is kept.
- [Permissions](reference/permissions.md): every credential, and what it allows.
- [Security](reference/security.md): what an install protects, and what it trusts.

## Project

- [Changelog](../CHANGELOG.md): what changed in each release.
- [Contributing](../CONTRIBUTING.md): working on infrared itself.
