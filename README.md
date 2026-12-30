<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/banner-dark.svg">
  <img alt="infrared: monitoring for your stack, on one live map. A repository, a deploy, a runtime and an endpoint, each passing, joined by a line that a light travels along from commit to live." src=".github/readme/banner-light.svg">
</picture>

<p align="center">
  <a href="https://www.npmjs.com/package/getinfrared"><img alt="npm" src="https://img.shields.io/npm/v/getinfrared?label=npm&labelColor=0a0f14&color=e0379a"></a>
  <a href="https://github.com/harrison-jennings/infrared/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/harrison-jennings/infrared/ci.yml?branch=main&label=ci&labelColor=0a0f14"></a>
  <a href="LICENSE"><img alt="Licence: MIT" src="https://img.shields.io/badge/licence-MIT-e0379a?labelColor=0a0f14"></a>
</p>

<p align="center">
  <a href="docs/install.md"><b>Install guide</b></a> ·
  <a href="docs/install-with-an-agent.md">Install with an agent</a> ·
  <a href="https://infrared.harrisonjennings.au/demo/">Demo</a> ·
  <a href="https://infrared.harrisonjennings.au/builder/">Topology builder</a> ·
  <a href="https://infrared.harrisonjennings.au/docs/">Docs</a>
</p>

infrared is stack monitoring that runs in your own Cloudflare account. Its main interface is a
live map of each project, from commit and CI to deploy, runtime and live address, with each address
checked every minute. It runs on Cloudflare Workers Paid (US$5 a month) and uses a few percent of
what that plan includes.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="site/src/assets/screens/control-dark-2160.webp">
  <img alt="The Control Room: one site down and a scheduled job failed, with counts by state, the last 60 cycles, open incidents, recent recoveries and the providers each project runs on." src="site/src/assets/screens/control-light-2160.webp">
</picture>

## One live map of each project

Each project's repository, pipeline, runtime and endpoints, with what their providers' status pages
report beside each node, and its latest change traced from commit to deploy. Read-only connectors
fill it in: a GitHub App for CI, deploys, pull requests and previews; a Cloudflare token for Worker
deployments, bindings and cron triggers; and the VS Code Marketplace, Open VSX and npm for
published versions. Anything else can send signed reports.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/control-project-dark-1440.webp">
  <img alt="A project on the map: its repository, a Workers Builds deploy and its Worker, a failed release workflow, the site in an outage, a domain whose name servers changed, and two marketplace listings." src="docs/images/control-project-light-1440.webp">
</picture>

## When something breaks

By default, two failures in a row open an incident, with one alert email when it opens and one when it
recovers. The incident shows what infrared saw and where to look, and what changed around it:
deploys, commits and provider incidents on that endpoint's path.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/incident-look-dark-1440.webp">
  <img alt="An incident's Where to look: the last pass and first failure, DNS, certificate and domain, links to the Worker's logs, builds and commits, and a deploy and a rollback that happened at the same time." src="docs/images/incident-look-light-1440.webp">
</picture>

## And the rest

- **Heartbeats** catch scheduled jobs that go quiet or fail.
- **Domains and certificates:** name servers, DNSSEC and renewal dates from DNS and the registries,
  and certificates from Certificate Transparency.
- **A public status page** from a separate Worker, with incident updates and planned maintenance.
- **Uptime** over 30 and 90 days, with CSV and printable exports.
- **It watches itself:** an outside heartbeat service hears from every cycle, so infrared going
  quiet is noticed too. A failure drill rehearses the whole path.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/status-now-dark-1440.webp">
  <img alt="The public status page: an outage with two updates, and maintenance in progress." src="docs/images/status-now-light-1440.webp">
</picture>

## Install

You need a Cloudflare account on Workers Paid with a domain on it, Cloudflare Zero Trust (the free
plan covers 50 people), a [Resend](https://resend.com) account for alert email, and Node.js 22.12
or later.

```sh
npm create infrared my-infrared
cd my-infrared
npm install
npx wrangler login
npx infrared setup
```

An install is a small repository of your own, holding your settings and topology and depending on
the `getinfrared` package. Workers Builds deploys it, behind Cloudflare Access, and each release
arrives as a Dependabot pull request. [The install guide](docs/install.md) takes about an hour, or
[a coding agent can do it with you](docs/install-with-an-agent.md).

## How it runs

- **Two Workers:** the dashboard (a React app, its API and signed webhooks) and the public status
  page, which only reads a snapshot from Workers KV.
- **Workflows** run a monitoring cycle every minute, read providers' status feeds every 5 minutes,
  and reconcile the GitHub and Cloudflare connectors every 15.
- **One D1 database** holds compact check history.
- **Your topology** is YAML, validated against a JSON Schema at build time.

Each connector reads only what its manifest lists, and refuses to run with more access than that.
See [what runs in your account](docs/what-runs.md), [costs](docs/costs.md),
[security](docs/reference/security.md) and [permissions](docs/reference/permissions.md).

## Contributing and security

[CONTRIBUTING.md](CONTRIBUTING.md) covers working on infrared, from local development and tests to
how changes are made. Report vulnerabilities privately, as [SECURITY.md](SECURITY.md) describes.
What changed in each release is in [CHANGELOG.md](CHANGELOG.md).

## Licence

infrared is licensed under the [MIT License](LICENSE). The third-party software, fonts and marks it
ships with are listed, with their licences, in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
