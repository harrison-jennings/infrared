# Permissions

Everything infrared can do in another system, who holds the access and why it's needed. Monitoring,
incidents, alert email and the public status page need only three things: your Cloudflare account,
Access in front of the dashboard and a Resend key that can only send. Every connector is off until
you give it a credential, and those credentials are read-only.

How each credential is kept and what a leaked one can do are in [security](security.md).

## At a glance

| Access                                          | Held by                      | What it allows                                               | Needed for            |
| ----------------------------------------------- | ---------------------------- | ------------------------------------------------------------ | --------------------- |
| [Your Wrangler sign-in](#your-wrangler-sign-in) | You, on your machine         | Managing your Cloudflare account                             | Setup, teardown       |
| [Workers Builds](#workers-builds)               | Cloudflare                   | Deploying the two Workers and changing their storage         | Deploying from GitHub |
| [Cloudflare Access](#cloudflare-access)         | Cloudflare                   | Deciding who opens the dashboard; letting `/hooks/*` through | Always                |
| [Resend API key](#alert-email)                  | Dashboard Worker secret      | Sending email from one domain                                | Alert email           |
| [Resend webhook](#alert-email)                  | Resend, signed with a secret | Posting delivery events to infrared                          | Optional              |
| [GitHub App](#github)                           | Dashboard Worker secrets     | Reading CI, builds, deploys and pull requests                | Optional              |
| [Cloudflare API token](#cloudflare)             | Dashboard Worker secret      | Reading the topology's Workers' metadata                     | Optional              |
| [Report keys](#reporters-and-the-watchdog)      | Worker secrets and reporters | Signing reports for one reporter's nodes and heartbeats      | Optional              |
| [Watchdog URL](#reporters-and-the-watchdog)     | Dashboard Worker secret      | Pinging an outside heartbeat service                         | Optional              |

## Running infrared

### Your Wrangler sign-in

`infrared setup`, `infrared deploy` run by hand, `infrared teardown` and `wrangler secret put` run
Wrangler with your own sign-in (`npx wrangler login`), which can manage your whole Cloudflare
account. infrared never reads or keeps it. With it, the commands:

- **setup** creates two D1 databases and two KV namespaces, and sets `MONITORING_ENABLED` and
  `ALERT_RECIPIENTS_JSON`;
- **deploy** applies database migrations and deploys a Worker;
- **teardown** deletes the install's Workers, Workflows, databases and namespaces, after you type its
  name.

### Workers Builds

Deploying from GitHub uses Cloudflare's own build service. Connecting a Worker gives it two things,
both held by Cloudflare:

- **Access to your repository** through Cloudflare's GitHub app. Give it only the install's
  repository.
- **An API token** that Cloudflare creates when you connect (or one you choose), able to deploy
  Workers and change their storage. Each build runs `infrared build` and then `infrared deploy` or
  `infrared preview` with it, which apply database migrations, deploy the Worker, and on a Preview
  fill the Preview database and namespace with sample data. Its permissions are under **My Profile →
  API Tokens**.

### Cloudflare Access

The dashboard sits behind three Access applications, which you create (two) or Cloudflare creates
(one) in Zero Trust:

| Application                   | Covers                          | Policy                           |
| ----------------------------- | ------------------------------- | -------------------------------- |
| The dashboard                 | The dashboard's domain          | Allow, for the people who use it |
| The webhooks                  | The same domain, path `hooks/*` | Bypass, for Everyone             |
| `<name> - Cloudflare Workers` | The Worker's Preview addresses  | Allow, for the people who use it |

infrared needs no permission in Access. The Worker only verifies the tokens Access signs, with the
public keys at `<team>.cloudflareaccess.com/cdn-cgi/access/certs`.

### Alert email

- **API key:** create it with **Sending access**, restricted to the domain alerts come from. infrared
  only ever sends email; a full-access key could also read sent mail and change domains.
- **Delivery events** (optional): a Resend webhook to `/hooks/resend` with the events
  `email.delivered`, `email.opened` and `email.bounced`, signed with `RESEND_WEBHOOK_SECRET`. Resend
  tells infrared what happened to each email, so the key never needs to read anything.
- **Open tracking** (optional): turned on for the sending domain in Resend. It adds a tracking pixel
  to each alert.

## Connectors

Every outside read goes through a connector. Each one declares its manifest in code: what it reads,
the credential and permissions it needs and why, where it may connect and what it keeps. This
section and the System page's Sources tab are both built from those manifests, so they can't drift
from the code.

The GitHub and Cloudflare connectors check their credentials: GitHub's on every read, Cloudflare's
every six hours and on every read while it has a problem, and stop the connector with the reason on
the Sources tab. The GitHub App stops on any permission beyond its manifest, any write, or one
missing ([GitHub](../connectors/github.md#the-credential-guard)). The Cloudflare token stops when it
can read Worker code or reaches Workers outside the topology; Cloudflare doesn't let a token see its
own permissions, so any others go unseen ([Cloudflare](../connectors/cloudflare.md#the-credential-guard)). The GitHub App also subscribes to the events
Check run, Deployment status, Pull request, Status and Workflow run, which it receives at `/hooks/github`.

<!-- Generated from src/shared/connectors.ts by npm run docs:permissions -->

| Connector                                   | Credential                                                     | Permissions                                                            | Connects to                                                                                 |
| ------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| [Status pages](#status-pages)               | None                                                           | None                                                                   | the addresses the topology names                                                            |
| [Google Cloud status](#google-cloud-status) | None                                                           | None                                                                   | `status.cloud.google.com`                                                                   |
| [GitHub](#github)                           | GitHub App (`GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET`) | Metadata; Actions; Checks; Commit statuses; Deployments; Pull requests | `api.github.com`                                                                            |
| [Cloudflare](#cloudflare)                   | Account API token (`CLOUDFLARE_API_TOKEN`)                     | Workers Metadata Read-Only, specified Workers                          | `api.cloudflare.com`                                                                        |
| [Public listings](#public-listings)         | None                                                           | None                                                                   | `marketplace.visualstudio.com`, `open-vsx.org` and `registry.npmjs.org`                     |
| [Domains](#domains)                         | None                                                           | None                                                                   | `cloudflare-dns.com`, `data.iana.org` and the RDAP server IANA's file names for each domain |
| [Certificates](#certificates)               | None                                                           | None                                                                   | `api.certspotter.com`                                                                       |

### Status pages

- **Reads:** Atlassian Statuspage summaries.
- **Credential:** None.
- **Connects to:** the addresses the topology names.
- **Keeps:** component states, provider incidents and maintenance, for 90 days.

### Google Cloud status

- **Reads:** Google Cloud's public incident feed.
- **Credential:** None.
- **Connects to:** `status.cloud.google.com`.
- **Keeps:** provider incidents, for 90 days.

### GitHub

- **Reads:** CI, builds, deploys and pull requests, through a GitHub App.
- **Credential:** GitHub App (`GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET`).
- **Connects to:** `api.github.com`.
- **Keeps:** commits, runs, pull requests and previews, for 90 days.

| Permission      | Access | Why                                                    |
| --------------- | ------ | ------------------------------------------------------ |
| Metadata        | Read   | Required by GitHub for every App                       |
| Actions         | Read   | Workflow runs and their steps; never logs or artifacts |
| Checks          | Read   | Workers Builds builds and commit details               |
| Commit statuses | Read   | Vercel builds and deploys                              |
| Deployments     | Read   | Preview addresses the repository records               |
| Pull requests   | Read   | Open pull requests                                     |

### Cloudflare

- **Reads:** Workers' deployments, bindings and cron schedules, through an account API token.
- **Credential:** Account API token (`CLOUDFLARE_API_TOKEN`).
- **Connects to:** `api.cloudflare.com`.
- **Keeps:** deployments and resource bindings and schedules, for 90 days.

| Permission                                    | Access | Why                                                                                                   |
| --------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------- |
| Workers Metadata Read-Only, specified Workers | Read   | Deployments, bindings and cron schedules of the topology's Workers; never their code or secret values |

### Public listings

- **Reads:** Live versions on the VS Code Marketplace, Open VSX and npm, from their public APIs.
- **Credential:** None.
- **Connects to:** `marketplace.visualstudio.com`, `open-vsx.org` and `registry.npmjs.org`.
- **Keeps:** live versions and the versions listed, for 90 days.

### Domains

- **Reads:** Listed domains' name servers, DNSSEC and addresses over DNS over HTTPS, and their registration from the registries' RDAP servers.
- **Credential:** None.
- **Connects to:** `cloudflare-dns.com`, `data.iana.org` and the RDAP server IANA's file names for each domain.
- **Keeps:** name servers and their changes; DNSSEC; and expiry, registrar and status codes, for 90 days.

### Certificates

- **Reads:** Certificates issued for monitored HTTPS hosts, from Certificate Transparency logs through SSLMate's Cert Spotter API.
- **Credential:** None.
- **Connects to:** `api.certspotter.com`.
- **Keeps:** each host's newest certificate: its dates, issuer and names, for 90 days.

<!-- End of generated section -->

## Reporters and the watchdog

- **Report keys** grant nothing anywhere else. Each is a random secret shared between infrared
  (`REPORT_KEY_<ID>`) and one reporter, which signs its reports with it. A report can write only the
  nodes and heartbeats that name its reporter ([reporting](../guides/reporting.md)).
- **The watchdog URL** is an outside heartbeat service's address. Each completed cycle sends it one
  GET; the URL is the only credential ([watchdog](../guides/running.md#watchdog)).
