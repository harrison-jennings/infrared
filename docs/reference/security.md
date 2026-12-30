# Security

infrared is self-hosted. Each install is a pair of Workers in its owner's own Cloudflare account,
deployed from the owner's own repository. There's no infrared service, no account with the project
and nothing sent back to it. This page covers what an install protects, who it trusts, what can go
wrong and what stops it, and what's left to whoever runs it.

Every permission an install asks for, and why, is in [permissions](permissions.md). To report a
vulnerability, see [SECURITY.md](../../SECURITY.md).

## What's worth protecting

| Asset                              | Where it lives                                     | Why it matters                                                                                     |
| ---------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Credentials                        | Worker secrets on the dashboard Worker, only       | Each one can send email, read a platform or write records ([below](#credentials))                  |
| Alert recipients                   | The `ALERT_RECIPIENTS_JSON` secret, only           | Email addresses; the notification log refers to each by its position in the list, never by address |
| Check history, incidents and notes | D1                                                 | Internal notes and failure details are private; incidents and updates are kept indefinitely        |
| Connector and report records       | D1                                                 | Commit messages and error lines, unless `privacy: minimal`                                         |
| The topology                       | The install's repository, compiled into the Worker | Monitored URLs, repositories and how projects fit together                                         |
| The right to speak for the owner   | The dashboard                                      | Public updates, maintenance windows (which silence alerts) and drills                              |
| The public snapshot                | Workers KV                                         | Public by design, so its integrity matters, not its secrecy                                        |

### Credentials

| Secret                   | Lets its holder                                                          | Scope                                                                       |
| ------------------------ | ------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| `RESEND_API_KEY`         | Send email from the sending domain                                       | Sending access only, for one domain                                         |
| `RESEND_WEBHOOK_SECRET`  | Sign delivery events (delivered, opened, bounced)                        | Optional                                                                    |
| `GITHUB_APP_PRIVATE_KEY` | Read CI, builds, deploys and pull requests of the installed repositories | Read-only App with no Contents; checked by the credential guard             |
| `GITHUB_WEBHOOK_SECRET`  | Sign GitHub's webhook deliveries                                         | Optional, with the App                                                      |
| `CLOUDFLARE_API_TOKEN`   | Read the topology's Workers' deployments and bindings                    | Workers metadata, read-only; checked by the credential guard                |
| `REPORT_KEY_<ID>`        | Sign reports for one reporter's nodes and heartbeats                     | [What a leaked key can do](../guides/reporting.md#what-a-leaked-key-can-do) |
| `WATCHDOG_URL`           | Ping the outside heartbeat service                                       | The URL is the credential                                                   |
| `CERTSPOTTER_API_KEY`    | Raise Cert Spotter's free limit                                          | Optional                                                                    |

None of them is ever stored in D1 or KV, logged, returned by the API or shown in the dashboard. The
System page says only whether each is set, and for the watchdog, its service's host name. infrared holds no Cloudflare management token and no
cloud-provider credentials, and the settings file and topology, which are committed, hold none at
all.

## Components and boundaries

```
                         Cloudflare Access
   operators ───────────────▶ dashboard Worker ────▶ D1
                              (web app and /api)
                                     │ ▲
                     snapshot, every │ │ /hooks/* (no Access; each path
                              minute ▼ │  checks its own signature)
                                    KV ◀──────── GitHub, Resend, reporters
                                     │
   anyone ──────────────────▶ status Worker
                              (reads KV only)

   dashboard Worker ──▶ monitored sites, api.github.com, api.cloudflare.com, Resend,
                        status feeds, DNS and RDAP, Cert Spotter, npm, the watchdog
```

1. **The dashboard and its API** sit behind Cloudflare Access. Everyone the Access policy lets in is
   an operator, with the same rights.
2. **`/hooks/*`** is outside Access, through a Bypass application on that path. Each endpoint
   authenticates its own requests.
3. **The status page** is a separate, public Worker. Its only binding is the KV namespace it reads.
4. **Previews** are served on `workers.dev`, behind a separate Access application, with a separate
   database and no secrets.
5. **Outbound requests** go to the topology's sites and a fixed list of hosts.
6. **Build and deploy** run from the install's repository through Workers Builds, from the npm
   package.

## Who it defends against

- **Anyone on the internet.** They can reach the status page, `/hooks/*` and the Access sign-in.
- **A hostile or compromised site or provider.** It controls the responses infrared reads.
- **A leaked credential.** One report key, webhook secret or API token.
- **A malicious website** visited by a signed-in operator.
- **A compromised dependency** or a tampered package.

infrared trusts, and can't protect against:

- **operators**, the people the Access policy lets in;
- **anyone who can deploy**: who can push to the install's production branch, or who has access to
  its Cloudflare account. They can run any code with every secret;
- **the platforms it runs on**: Cloudflare, and GitHub, Resend and npm where they're used.

## Threats and what stops them

### The dashboard and API

- **Reaching it without signing in.** Access authenticates every request at the edge. The Worker
  also verifies the Access JWT on every API request against the team's published keys (RS256, the
  team as issuer, the application's audience), so a removed or misconfigured Access application
  leaves the API refusing requests, not open. The custom domain accepts only the production
  application's audience; a `workers.dev` address also accepts the Previews application's.
- **Cross-site requests.** Anything that changes state must carry an `Origin` equal to the
  dashboard's own, so another site can't use a signed-in operator's session.
- **Script injection and framing.** The dashboard renders everything it shows as text. Its page
  sends a strict Content Security Policy (only its own files, no inline script or style, no outside
  requests) and refuses to be framed. Browsers are told to use only HTTPS for its host (HSTS, for
  two years, without the zone's other names).
- **Leaks through errors and caches.** Errors return a fixed code, never exception details. API
  responses are `no-store`.
- **Using "Check again now" as a request generator.** At most once every 30 seconds per monitor.
- **The local bypass.** Requests to `localhost`, `127.0.0.1` or `[::1]` skip the JWT check, for
  development and tests. Cloudflare routes by hostname, so a deployed Worker never receives them.

### Webhooks and reports

- **Forged requests.** Each webhook and the report endpoint check an HMAC-SHA256 signature in constant time before
  parsing the body or touching the database. An endpoint whose secret isn't set answers 404, as if
  it didn't exist.
- **Replays.** Resend's and reports' signed times must be within 5 minutes. Each GitHub delivery
  and report ID is handled once (kept 3 days), and forgotten if handling it fails, so it can be sent
  again. A repeated Resend event changes nothing: each records only the first time it's seen.
- **Floods.** Bodies are capped (64 KB for Resend, 1 MB for GitHub, 8 KB for reports) as they're
  read, so one with no length or a false one is refused once it passes the cap. Reports are limited
  to 60 a minute per reporter, and to the reporter's daily cap. A Cloudflare rate-limiting rule on
  `/hooks/*` limits what a flood of unsigned requests costs
  ([GitHub connector](../connectors/github.md#one-time-setup)).
- **Writing beyond scope.** A reporter writes only the nodes and heartbeats that name it. Runs,
  versions and webhook records are context: they never open incidents or send email. Heartbeat runs
  are judged like checks, so a leaked report key can hide or raise its own heartbeats' incidents
  until it's rotated ([details](../guides/reporting.md#what-a-leaked-key-can-do)).
- **Other people's commits.** In a public repository, anyone can open a pull request from a fork,
  name its branch `main` and change its workflows. A fork's runs and pull requests keep the fork's
  name on their branch (`someone:main`, as GitHub labels it), so they're only ever that pull
  request's CI: never the default branch's, a deploy or a check, and the fork's commits are never
  the repository's changes. Vercel's statuses and previews count only when Vercel's App posted them.
- **The drill target.** `/hooks/drill` answers only whether a drill is failing, takes only reads and
  doesn't exist between drills.

### Outbound requests

- **Pointing infrared at internal addresses.** Request targets come only from the committed topology
  and a fixed list of API hosts; nothing a visitor or webhook sends becomes a URL. Workers have no
  route into private networks, and checks go through Cloudflare's public front door
  (`global_fetch_strictly_public`).
- **Hostile responses.** Every request has a hard timeout, and every answer is read only up to a
  size cap. Checks follow at most two redirects, to HTTPS targets without credentials; every other
  request follows none. Check bodies and headers are never stored. Connector responses are
  validated, length-capped and mapped into infrared's own records, which the dashboard renders as
  text.
- **Credentials sent to the wrong host.** Each token is sent only to its own API host, with no
  redirects: GitHub's to `api.github.com`, Cloudflare's to `api.cloudflare.com` (GET only).
- **Over-broad credentials.** The GitHub guard reads the App's permissions back from GitHub and
  stops the connector, before it reads anything, when it has any permission beyond its manifest,
  any write, or one missing. Cloudflare doesn't let a token see its own permissions, so its guard
  tests what it can: a token that can read any Worker's code, or that reaches Workers outside the
  topology, stops the connector. Any other permission on the token goes unseen, so it's the owner's
  to keep off, and infrared sends only GETs whatever the token allows.

### The public status page

- **Leaking private data.** The status Worker has no database, no secrets and no outbound requests.
  The snapshot it reads is built by copying fields from an allowlist, by name, and a test fails on
  any field outside it. Monitor URLs, IDs, failure reasons, response details, email and internal
  notes never reach it.
- **Script injection.** The page is rendered on the server with everything escaped; written updates
  turn web and email addresses into links and interpret nothing else. A strict Content Security
  Policy allows only the page's own files, no inline script or style, and no framing, and HSTS
  keeps browsers on HTTPS for its host.
- **A bad snapshot.** A snapshot the page can't read or render shows "Status isn't available yet",
  never an error page.
- **What is public.** The page's title and links, each listed service's chosen name, state and 90
  days of history, written updates and maintenance windows with their notes.

### Alert email

- Recipients live only in a secret. The Resend key needs only sending access.
- Everything in an email is escaped.
- Email passes through Resend, which sees its content and recipients.

### Previews

Previews read their own database, have no alert secrets and never run the monitoring Workflow, so a
Preview can never check a site or send email. The dashboard's Previews sit behind their own Access
application. The status page's Previews are public, and only ever show sample data.

### Build, release and updates

- **Releases** are published by a GitHub Actions workflow through npm's trusted publishing: the
  repository holds no npm token, and npm adds provenance linking each version to the commit and run
  that built it. The workflow publishes only a commit whose CI passed. Actions are pinned to commit
  hashes, and each workflow has only the permissions it needs.
- **Wrangler** is pinned to the exact version each release was checked with, so an install never
  takes a newer one until it updates infrared. Wrangler's own dependencies follow its ranges, and
  the install's lockfile fixes them on its first `npm install`. Before publishing, the release
  installs the packed package with npm in an empty project and bundles both Workers there.
- **Forks** never deploy, and their pull requests' CI runs without the repository's secrets. The
  workflow that records deployments acts only on checks from Cloudflare's own GitHub App, so a
  fork's job named like a Workers Builds check records nothing.
- **Installs** take updates as Dependabot pull requests, and each one's Preview can be tried before
  merging. Workers Builds deploys whatever reaches the production branch, with Cloudflare's own build
  token.
- **The update check** asks npm's public registry for the latest version once a day, sending nothing
  about the install. `updateCheck: false` in `infrared.jsonc` turns it off.

## Who it talks to

infrared sends nothing to the project. These are the services an install contacts, and what each
learns:

| Service                                             | What it receives                                  | When                               |
| --------------------------------------------------- | ------------------------------------------------- | ---------------------------------- |
| The monitored sites                                 | A GET with infrared's user agent; no cookies      | Every minute                       |
| Resend                                              | Alert emails and their recipients                 | When an incident opens or recovers |
| GitHub                                              | Authenticated reads of the installed repositories | With the GitHub App                |
| Cloudflare's API                                    | Reads of the topology's Workers                   | With the Cloudflare token          |
| Status pages and Google Cloud's status feed         | A plain GET                                       | Every 5 minutes, for each in use   |
| `cloudflare-dns.com`, `data.iana.org`, RDAP servers | The topology's domain names                       | For each declared domain           |
| Cert Spotter                                        | The monitored hostnames                           | For certificate checks             |
| npm's registry                                      | A plain GET                                       | Once a day, unless turned off      |
| Your Access team domain                             | A request for Access's public signing keys        | When verifying sign-ins            |
| The watchdog service                                | One GET                                           | After each cycle, if set           |

## What's left to the owner

- **Keep the Access policy tight.** Everyone it lets in can post public updates, schedule maintenance
  that silences alerts and run drills. There are no roles, and infrared doesn't record which operator
  did what; Access logs record sign-ins.
- **Protect what deploys.** Require reviews on the install repository's production branch, and use
  two-factor authentication on GitHub, Cloudflare, Resend and npm.
- **Scope the credentials as the docs say.** The GitHub guard catches an over-broad App. The
  Cloudflare guard catches a token that can read Worker code or reaches other Workers, but not other
  permissions on it. The Resend key's scope is the owner's to check.
- **Rotate a key that may have leaked**: [GitHub](../connectors/github.md#rotating-and-revoking),
  [Cloudflare](../connectors/cloudflare.md#rotating-and-revoking), [reporters](../guides/reporting.md#rotating-a-key).
- **Choose `privacy: minimal`** if commit messages or error lines shouldn't be kept.
- **Keep secrets out of committed files.** `infrared.jsonc` and the topology are meant to be
  committed and need none.
- **Stay up to date** by merging infrared's updates.

## Known limits

- **A Cloudflare-wide outage** takes infrared down with it. An outside watchdog
  ([watchdog](../guides/running.md#watchdog)) catches infrared going quiet.
- **One level of access.** Every operator has every right, and actions aren't attributed to people.
- **Monitored sites see infrared.** Its checks identify themselves in the user agent.
- **No encryption of its own.** D1 and KV are encrypted at rest by Cloudflare; infrared adds nothing
  on top. `infrared teardown` deletes an install's Workers, databases and namespaces.
