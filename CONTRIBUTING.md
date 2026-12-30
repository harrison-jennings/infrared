# Contributing

This guide covers how to work on infrared and what every change must meet. Running an install of
the published package is in [installing](docs/install.md), [connectors](docs/connectors/README.md)
and [running infrared](docs/guides/running.md).

## How it's maintained

infrared is maintained by one person. Issues are read, usually within a week, but there's no
promise of a response time. Only the latest release is supported. Security issues go through
[SECURITY.md](SECURITY.md), never a public issue.

Pull requests that fix bugs are welcome. For a new feature, open an issue first, so we can agree
it fits before you build it.

## Licence of contributions

infrared is licensed under the [MIT License](LICENSE). By contributing, you agree that your
contribution is licensed under the MIT License too.

Sign off each commit with `git commit -s`. The `Signed-off-by` line certifies that you wrote the
change, or otherwise have the right to submit it under the project's licence, as set out in the
[Developer Certificate of Origin](https://developercertificate.org/).

## Getting started

Prerequisites: Node.js (the version in [`.node-version`](.node-version)) and npm.

```sh
npm install               # also generates Worker types and the compiled topology
cp .dev.vars.example .dev.vars
npm run db:migrate:local  # create the local D1 schema
npm run db:seed:local     # optional: load sample data (90 days of it)
npm run dev               # web client and Worker at http://localhost:5173
```

`.dev.vars` sets `MONITORING_ENABLED=false` and an empty recipient list, so nothing is checked or
emailed. The status page runs on its own: `npm run dev:status` serves it locally with the sample
snapshot that `npm run db:seed:local` writes to its local KV.

Locally, the minute schedule doesn't run by itself. To run one cycle on demand, trigger it against
the running dev server (use the port it prints):

```sh
npx wrangler workflows trigger infrared-monitor-cycle --local --port 5173
```

With `MONITORING_ENABLED=false` the cycle returns `disabled` and sends nothing. Set it to `true` in
`.dev.vars` only when you intend to send real requests to the monitored sites from your machine.
Checks from your machine reach whatever it can, your own network included: deployed Workers reach
only public addresses, but local development has no such limit. Automated tests never do: they run
with monitoring disabled and block every outbound request.

## Workflow

- **Never commit directly to `main`.** Every change goes through a pull request.
- **Branch names describe the change**, using a prefix: `feat/`, `fix/`, `chore/`, `docs/`,
  `content/`, `refactor/` or `test/`. For example: `feat/incident-state-machine`.
- **Keep pull requests focused.** Prefer one complete, reviewable increment per pull request.
  Open a draft early so the scope stays visible.
- **Fill in the pull-request template**, including cost, security and rollback sections.
- **CI runs on every pull request**, from forks too, and needs no secrets. A maintainer approves
  the first run for a new contributor.
- **Pull requests are squash-merged**, so the title becomes the commit on `main`. Write titles and
  commit messages that describe the outcome (for example, "Open incidents after two consecutive
  failures"), not the activity.

## Definition of done

A change is complete when:

- `npm run check` passes: formatting, linting, type-checking, unit tests, the Worker, site and
  package builds, the Wrangler dry run and the end-to-end tests.
- New behaviour is covered by tests. Checks are never weakened or suppressed to make a build pass.
- Documentation is updated in the same pull request when behaviour, configuration or operations
  change.
- The diff contains only intentional files: no editor state, local databases, logs, build output
  or temporary scripts.

## Comments

Comments explain what the code can't say for itself. Keep:

- **Why:** platform limits, security choices and behaviour that isn't obvious.
- **Doc comments on exported types and functions**, which show in editors.

Leave out comments that restate the code, narrate what it does step by step, record history
("changed in…", "used to…") or say anything personal. What changed and why belongs in the pull
request and [CHANGELOG.md](CHANGELOG.md).

## Scripts

| Script                     | Purpose                                                                            |
| -------------------------- | ---------------------------------------------------------------------------------- |
| `npm run dev`              | Start the local development server                                                 |
| `npm run build`            | Build the web client and Worker into `dist/`                                       |
| `npm run preview`          | Build, then serve the production build locally                                     |
| `npm run dev:demo`         | Start the in-browser demo at http://localhost:5173/demo/                           |
| `npm run build:demo`       | Build the in-browser demo into `dist/demo`                                         |
| `npm test`                 | Run all tests (Node.js and Workers runtime projects)                               |
| `npm run test:watch`       | Run tests in watch mode                                                            |
| `npm run test:e2e`         | Run the Playwright end-to-end tests (first run `npx playwright install chromium`)  |
| `npm run lint`             | Lint with ESLint (type-aware)                                                      |
| `npm run typecheck`        | Type-check all TypeScript projects                                                 |
| `npm run format`           | Format with Prettier                                                               |
| `npm run types`            | Regenerate Worker runtime and binding types                                        |
| `npm run configure`        | Generate the Wrangler configuration from `infrared.jsonc`                          |
| `npm run topology`         | Validate and compile the topology                                                  |
| `npm run notices`          | Regenerate `THIRD_PARTY_NOTICES.md` from the production dependencies               |
| `npm run db:migrate:local` | Apply D1 migrations to the local database                                          |
| `npm run db:seed:local`    | Load sample data into the local database                                           |
| `npm run db:seed:preview`  | Load sample data into the shared Preview database                                  |
| `npm run deploy:check`     | Validate the Worker bundle with a Wrangler dry run                                 |
| `npm run package`          | Assemble `dist/package` and `dist/create-infrared` (after `npm run build`)         |
| `npm run package:pack`     | Write both packages as `.tgz` files in `dist`, to install without npm              |
| `npm run package:check`    | Build both packages and run `infrared deploy --dry-run` in a new throwaway install |
| `npm run release:check`    | Check `package.json`'s version and its changelog notes before tagging a release    |
| `npm run check`            | Run every check CI runs (except the dependency audit)                              |

## Tests

Vitest runs two projects:

- **node**: build scripts (`scripts/`), pure shared modules (`src/shared/`), the demo's in-page
  server (`src/demo/`) and repository-level tests in `test/`, such as configuration guards.
- **workers**: Worker, Workflow and D1 tests in `src/worker/`, executed inside the Workers runtime
  through
  [`@cloudflare/vitest-plugin`](https://developers.cloudflare.com/workers/testing/vitest-integration/).

Playwright end-to-end tests in `e2e/` drive the real web client in Chromium, with every `/api`
request answered by typed fixtures, so each interface state (outage, stale, disabled, Preview,
expired session) is deterministic. `e2e/demo.spec.ts` drives the in-browser demo instead, whose API
is the Worker's own code running in the page.

Automated tests never call production sites or send real email: Workers tests run with monitoring
disabled, inject a scripted `fetch` into checks, and block every real outbound request.

## Where the code lives

```text
.github/          CI, release and deployment workflows, Dependabot and pull-request template
config/           The demo and starter topologies, the settings example and JSON Schemas
docs/             The documentation, also published on the website: guides, connectors, reference
e2e/              Playwright end-to-end tests and API fixtures
migrations/       D1 schema migrations
scripts/          Build-time scripts, including the topology compiler
site/             The website: home page, docs, demo and topology builder
src/
  cli/            The infrared command an install runs
  create/         npm create infrared, which starts a new install
  demo/           The in-browser demo: the web client with the Worker's code in the page
  shared/         Types and pure modules shared by the Worker, web client and scripts
  web/            React web client
  worker/         Worker entry point, API, monitoring Workflow and data access
status/           The public status page, a separate Worker
test/             Repository-level tests run in Node.js
index.html        Web client entry document
infrared.jsonc    This repository's own install's settings, from which the Wrangler configuration is generated
```

Inside the Worker:

| Component           | Location                              | Responsibility                                        |
| ------------------- | ------------------------------------- | ----------------------------------------------------- |
| Worker entry point  | `src/worker/index.ts`                 | Exports the fetch handler and the Workflow classes    |
| Request handler     | `src/worker/handler.ts`               | Serves `/api/*` and `/hooks/*`, counting D1 usage     |
| Monitoring Workflow | `src/worker/monitor/workflow.ts`      | Kill switch, monitor limit, run ID, the durable step  |
| Monitoring cycle    | `src/worker/monitor/run.ts`           | The durable step's work, from checks to usage         |
| Cycle               | `src/worker/monitor/cycle.ts`         | Runs checks, applies transitions, writes one batch    |
| State machine       | `src/worker/monitor/state-machine.ts` | Pure runtime-state and incident transitions           |
| Check               | `src/worker/monitor/check.ts`         | One HTTP check: timeout, redirects, byte-limited read |
| Assertions          | `src/worker/monitor/assertion.ts`     | Evaluates `status`, `html` and `exact` assertions     |
| Alert email         | `src/worker/notify/`                  | Alert configuration, messages, Resend delivery        |
| Retention           | `src/worker/maintenance/`             | Daily cleanup of expired history                      |
| Data access         | `src/worker/db/`                      | Prepared D1 statements                                |
| Public snapshot     | `src/worker/status/`                  | Builds the status page's data from an allowlist       |
| Connectors          | `src/worker/connectors/`              | Read outside sources into infrared's own records      |
| Reports             | `src/worker/hooks/events.ts`          | Signed reports from outside infrared                  |
| Heartbeats          | `src/worker/heartbeats/`              | Judges heartbeats' runs each cycle                    |

Static assets are served without invoking the Worker; only `/api/*` and `/hooks/*` run Worker
code. [What runs in your account](docs/what-runs.md) describes what runs and when.

### Generated files

| File                                                                           | Source                                                                                | Committed |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- | --------- |
| `worker-configuration.d.ts`                                                    | `wrangler types`, run on `npm install`                                                | No        |
| `wrangler.jsonc`, `wrangler.preview-migrations.jsonc`, `status/wrangler.jsonc` | `npm run configure` from `infrared.jsonc`, run on install and before builds and tests | No        |
| `src/generated/`                                                               | `npm run topology`, run on install and before build and tests                         | No        |
| `dist/`                                                                        | `npm run build`                                                                       | No        |
| `THIRD_PARTY_NOTICES.md`                                                       | `npm run notices`, after changing production dependencies                             | Yes       |

`infrared.jsonc` is checked against `config/infrared.schema.json`, and
`config/infrared.example.jsonc` shows every field. Edit it, never the generated files, and run
`npm run configure && npm run types` after changing it.

## The topology

| File                          | Purpose                                                        | Committed |
| ----------------------------- | -------------------------------------------------------------- | --------- |
| `config/topology.demo.yml`    | The demo topology this repository builds, tests and seeds from | Yes       |
| `config/topology.example.yml` | The smaller example a new install starts from                  | Yes       |
| `config/topology.schema.json` | JSON Schema (draft 2020-12) for structure and field limits     | Yes       |
| `scripts/compile-topology.ts` | Validates the YAML and writes the compiled JSON                | Yes       |
| `src/generated/topology.json` | Compiled output bundled into the Worker                        | No        |

`npm run topology` regenerates the JSON, and runs before every `npm run build`; CI fails if the
topology is invalid. Plain HTTP is accepted only for `localhost` URLs, and only when the compiler
runs with `--allow-http-localhost`, for local development and failure drills. It can't be set from
the YAML.

## Sample data

`scripts/seed.ts` writes realistic sample data for the compiled topology's monitors: 24 hours of
checks (one open incident, one recovered incident, a suspect monitor and an isolated failure), and
15-minute summaries going back 90 days with a few older incidents, for the 30- and 90-day views.
Heartbeats get 30 days of runs: the last one's newest run reported a failure, so its incident is
open, and the others' missed and failed runs have recovered. It **deletes existing data first**, so
the npm scripts only ever target the local or Preview database. `npm run db:seed:local` also writes
a matching sample snapshot for the status page to its local KV.

## D1 migrations

Migrations live in [`migrations/`](migrations). Deploys apply them: an install's `infrared deploy`
and `infrared preview` apply any new ones before deploying.

- **Write migrations that the running code tolerates.** Add tables and columns before the code that
  uses them is deployed; remove them only after no deployed code uses them. Never combine a
  destructive change with the code change that depends on it.
- **Local and tests.** `npm run db:migrate:local` applies migrations to the local database. Tests
  apply them automatically to an isolated database per test file.

## The demo

The in-browser demo is the dashboard with infrared's own Worker code answering its API in the page,
over the demo topology's sample data. It needs no database, secrets or Cloudflare account:

```sh
npm run dev:demo     # http://localhost:5173/demo/
npm run build:demo   # static files in dist/demo, for serving at /demo/
```

Each load starts from the sample data as of that moment, and monitoring runs each minute against a
simulated network, so "Check again now" works and incidents move on live. The website serves the
built files at `/demo/`, with the demo's own headers.

## The website

[infrared.harrisonjennings.au](https://infrared.harrisonjennings.au) is the project's website: the
home page, these docs, the demo and the topology builder. It's an [Astro](https://astro.build) site,
with [Starlight](https://starlight.astro.build) for the docs, in [`site/`](site). Its dependencies
are in the root `package.json` rather than a second one, because it draws parts of the app itself
(the mark, from [`src/web/hot-spot.ts`](src/web/hot-spot.ts), and the builder's map), and two copies
of a package such as React would both load.

```sh
npm run site:dev     # http://localhost:4321
npm run site:build   # the demo, then the site, into site/dist
npm run site:check   # type-checks the site's pages and scripts
```

`docs/` and `CHANGELOG.md` stay the one source. On every dev run and build,
[`sync-content.ts`](site/scripts/sync-content.ts) copies them into the site. A page's address is its
path (`docs/connectors/github.md` is `/docs/connectors/github/`, and a folder's `README.md` is the
folder's own address), its folder is its sidebar group, and its search title and description come
from [`docs.ts`](site/src/data/docs.ts), which lists every page in sidebar order. Links between docs
become site addresses and links to other files point at GitHub. A page `docs.ts` doesn't list, a
link to a file that doesn't exist, or a link to a heading a page doesn't have stops the build. It
also copies the JSON schemas to `/schemas/`, the address the topology schema's `$id` names. Nothing
it writes is committed.

Three reference pages are generated and committed, so readers on GitHub see them too:
[permissions](docs/reference/permissions.md) from the connectors' manifests
(`npm run docs:permissions`), and the [topology](docs/reference/topology.md) and
[infrared.jsonc](docs/reference/infrared-jsonc.md) references from their schemas
(`npm run docs:schemas`). Each has a hand-written introduction and a generated section between two
marker lines. Run the script after changing a manifest or a schema; a test fails while a page is
out of date, and another while a schema field has no description.

**Screenshots of the app** on the website and in the docs come from the demo:
`npm run site:screenshots` takes each one in both themes, once for every width it's shown at, and
saves it as lossless WebP: the website's in `site/src/assets/screens/`, the docs' in `docs/images/`.
Run it after changing what they show, and commit the files.
`npm run site:screenshots -- control-node project-head` takes only the docs screenshots named.
[`Screenshot.astro`](site/src/components/Screenshot.astro) serves the website's as they are. Don't
pass them through Astro's `<Image>` or save them as JPEG: Chromium dithers gradients, and resizing
or lossy compression smooths the dither into visible bands.

**The README's banner** (`.github/readme/`) is drawn by
[`site/src/og/banner.ts`](site/src/og/banner.ts), like the website's link cards, as an SVG in each
theme. Run `npm run site:banner` after changing it, and commit the files; a test fails while
they're out of date. The README's screenshots are the website's and the docs' own.

A docs page shows a screenshot as a `<picture>`, which GitHub shows in the reader's colour scheme:

```html
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/incidents-dark-1440.webp" />
  <img src="../images/incidents-light-1440.webp" alt="What it shows" />
</picture>
```

`sync-content.ts` turns each into the site's two images, one per theme, with every width the
script took, shown at the smallest and linked to the largest. A docs screenshot is a part of a
page (the script's `DOC_SHOTS`): a section with everything else on the page hidden, a project on
the map, or a panel opened over the page. The public status page's are rendered from the sample
snapshot (`scripts/seed/status.ts`) of the demo's topology. Each is shown at most 720 px wide, the
docs' text column.

**The topology builder** (`/builder/`, in [`site/src/builder/`](site/src/builder)) is the one page
that loads React, as an island. It runs infrared's own compiler in the browser. The site's Content
Security Policy refuses the code Ajv builds at run time, so
[`browser-plugin.ts`](scripts/topology/browser-plugin.ts) swaps the compiler's validator for the
same one generated at build time with Ajv's standalone code, and its `node:crypto` hash for a plain
SHA-256; a test checks both agree with the CLI's. The YAML text is the draft: the form's edits
change it in place through the `yaml` library's document ([`doc.ts`](site/src/builder/doc.ts)), so
comments and order stay, and new keys go where the schema lists them, found with the same walker as
the references. Each field's label and expected shape is in
[`rules.ts`](site/src/builder/rules.ts), and a test fails if a schema field has none. It draws the
map with the dashboard's own components and styles ([`tokens.css`](src/web/tokens.css),
[`parts.css`](src/web/parts.css) and the map's `canvas.css`). Its `MapEditor` context
([`map-link.tsx`](src/web/topology/map-link.tsx)) makes a node select itself instead of linking, and
says what the draft sets up in place of live state; the dashboard doesn't provide it.

## Trying a local build

`npm run package:pack` (after `npm run build`) writes both packages as files,
`dist/getinfrared-<version>.tgz` and `dist/create-infrared-<version>.tgz`, which an install can use
in place of the published packages, to try a change before it's released. To start a new install
from them, with `<repo>` the absolute path to this repository and `<version>` the version in its
`package.json`:

```sh
npx --package <repo>/dist/create-infrared-<version>.tgz create-infrared my-infrared
cd my-infrared
npm install <repo>/dist/getinfrared-<version>.tgz
```

Workers Builds can't reach a file on your machine, so before pushing the install to GitHub, keep
the package in its repository and install it from there:

```sh
mkdir vendor && cp <repo>/dist/getinfrared-<version>.tgz vendor/
npm install ./vendor/getinfrared-<version>.tgz
```

The rest of [the install guide](docs/install.md) is the same. To try a newer build in an existing
install, run `npm run package:pack` again and repeat the copy and the `npm install`. To go back to
the published package, run `npm install getinfrared` and remove `vendor/`. Releases to npm are
published by the maintainer; what changed in each is in [CHANGELOG.md](CHANGELOG.md).

## Dependencies

Add a dependency only when it solves a present problem better than a small amount of local code.
Remove dependencies that become unused. Commit `package-lock.json` with every dependency change.

A production dependency ships with infrared, so it must have a permissive licence (MIT, ISC, BSD or
Apache-2.0; OFL-1.1 for fonts). After changing production dependencies, run `npm run notices` to
regenerate [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md); a test fails while it's out of date.

## Secrets and sensitive data

- Never commit credentials, tokens, API keys or personal email addresses.
- Runtime secrets are set as Worker secrets, never in `infrared.jsonc` or the generated Wrangler
  configuration.
- Local secret values belong in `.dev.vars`, which is ignored by Git.
- infrared stores operational metadata only. Do not add code that persists response bodies,
  request or response headers, or visitor data.

## Adding a connector

Everything infrared learns from outside its own checks comes through a connector: code that reads
one kind of source and turns it into infrared's own records. Nodes, panels, incidents and messages
read those records, never a provider's response, so a new source is a new folder under
`src/worker/connectors/`, with no change to the interface:

- Turn the source's data into the records in `src/shared/records.ts`, and nothing else. Keep the
  provider's text as written and length-capped; don't add free-form fields.
- Add its manifest to `src/shared/connectors.ts`: what it reads, the credential and the smallest
  read-only permissions it needs and why, the hosts it may connect to, and what it keeps.
- Call only the hosts in the manifest, with a timeout and a size cap, and never store or log
  response bodies, headers or credentials.
- Take webhooks through `src/worker/hooks/webhook.ts`: a capped body, the signature checked before
  parsing, each delivery once, and 404 until the secret is set.
- With a credential, add a guard that reads the credential's permissions back from the provider and
  stops the connector, with a visible reason, if it has anything the manifest doesn't list.
- Test it against recorded responses, including malformed and oversized ones, and test that the
  credential never appears in log output.

Status pages that publish an Atlassian Statuspage feed need no code: they're declared in the
topology by URL.

## Cost safeguards

infrared runs on Cloudflare Workers Paid, and a default install stays under 30% of any amount the
plan includes (a test enforces this). Any change that adds bindings, scheduled runs, subrequests,
CPU or database writes must describe its impact against those amounts in the pull request; see
[cost and usage](docs/costs.md). R2, Durable Objects, top-level Cron Triggers and management API
tokens are deliberately absent, and a configuration test enforces this.
