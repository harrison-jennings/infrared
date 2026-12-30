# The infrared command

An install is its own repository with `getinfrared` as a dependency. The package's `infrared`
command builds and deploys it with Wrangler, which comes with the package. Run it from the
install's folder:

```sh
npx infrared <command>
```

The commands that read or change Cloudflare need a Wrangler login (`npx wrangler login`) or a
`CLOUDFLARE_API_TOKEN`.

## Starting an install

[The install guide](../install.md) walks through every step, including Access, alert email and
Workers Builds. In short:

```sh
npm create infrared my-infrared
cd my-infrared
npm install
npx wrangler login
npx infrared setup
```

`npm create infrared` writes the install's starting files into an empty folder: `package.json`
(depending on the same version of `getinfrared`), `.gitignore`, the example `topology.yml`, an empty
`icons/`, a Dependabot configuration that offers each new release as a pull request, and an
`AGENTS.md` for coding agents working in the install.

## An install's files

| Path             | What it is                                                                         | Committed |
| ---------------- | ---------------------------------------------------------------------------------- | --------- |
| `infrared.jsonc` | Settings: names, domains, Access, database and namespace IDs                       | Yes       |
| `topology.yml`   | Projects and monitors, as described in [the topology guide](../guides/topology.md) | Yes       |
| `icons/`         | Project icons named in the topology                                                | Yes       |
| `wrangler.jsonc` | The dashboard Worker's Wrangler configuration, from `infrared.jsonc`               | No        |
| `.infrared/`     | The compiled topology, assembled assets and the other Wrangler configurations      | No        |

`wrangler.jsonc` stays at the install's root so `npx wrangler secret put` finds the dashboard
Worker once a build has written it; before the first build, pass `--name <name>`. Both generated
paths are rewritten by every build: change `infrared.jsonc` instead.

## Commands

| Command                      | What it does                                                                                         |
| ---------------------------- | ---------------------------------------------------------------------------------------------------- |
| `infrared setup`             | Creates or finds the install's resources, asks for the settings and writes `infrared.jsonc`          |
| `infrared build`             | Compiles the topology, assembles the assets with the install's icons and generates the configuration |
| `infrared migrate`           | Applies the package's D1 migrations to the production database                                       |
| `infrared migrate --preview` | Applies them to the Preview database                                                                 |
| `infrared deploy`            | Builds, migrates production, then deploys the dashboard Worker                                       |
| `infrared deploy --status`   | Builds, then deploys the status page Worker                                                          |
| `infrared deploy --dry-run`  | Builds and bundles without migrating or uploading; the bundle goes to `.infrared/out/`               |
| `infrared preview`           | Builds, migrates the Preview database, adds sample data if it has none, then uploads a Preview       |
| `infrared preview --reseed`  | The same, replacing the Preview database's data with fresh sample data                               |
| `infrared preview --status`  | Builds, writes a sample snapshot to the Preview status namespace, then uploads a status page Preview |
| `infrared dev [--port 8787]` | Builds, migrates the local database, then runs the dashboard at `http://localhost:8787`              |
| `infrared doctor`            | Checks the install without changing anything                                                         |
| `infrared teardown`          | Deletes the install's Workers, Workflows, databases and status namespaces, after you type its name   |
| `infrared version`           | Prints the package's version                                                                         |

Previews never read production. Their sample data is built from the install's own topology: a day of
checks and 90 days of history with a few incidents, so a Preview shows how the dashboard looks with
data. It ages like real data; `infrared preview --reseed` brings it up to date. Preview monitoring
never runs, so nothing else changes it.

A deploy stops if the migrations fail, so the Worker never runs against a schema it doesn't expect.

## What setup does

1. Asks for the Worker name, the dashboard and status page domains, the name the dashboard greets,
   the alert sender and the Access team domain. Each answer can also be given as an option (`--name`,
   `--dashboard`, `--status-page`, `--display-name`, `--alerts-from`, `--team-domain`), which is
   how it runs without a terminal. It checks the answers before creating anything.
2. Finds the D1 databases `<name>` and `<name>-preview` and the KV namespaces `<name>-status` and
   `<name>-status-preview`, creating any that don't exist.
3. Lists the two Access applications to add, then asks for the dashboard application's audience
   tag (`--aud`).
4. Writes `infrared.jsonc`.
5. Sets `MONITORING_ENABLED` to `false` and `ALERT_RECIPIENTS_JSON` to `[]` if they aren't set, so
   the first deploy starts with monitoring off and no alert email.

Run it again at any time: it keeps the resources and values that are there, offering them as the
defaults, and never deletes anything. After the first deploy, turn on Access for the Worker's
Previews and add that application's audience tag as `access.previewAud` (or run setup with
`--preview-aud`). Until then, Previews refuse every request.

## What teardown deletes

Both Workers (their custom domains go with them), the four Workflows, both databases and both
status namespaces, with all their data. It lists them first and deletes nothing unless you type
the install's name (`--confirm <name>` without a terminal). A database is deleted only if its name
still belongs to the ID in `infrared.jsonc`. The Access applications and `infrared.jsonc` stay:
remove the applications in Zero Trust, and any policies you made only for them (under **Access →
Policies**, a policy no application uses shows 0 applications).

## Updating

Updating an install, with or without Workers Builds, is in
[updating](../guides/updating.md).

## What doctor checks

- `infrared.jsonc` and `topology.yml` are valid, and every icon the topology names exists.
- The databases in `infrared.jsonc` exist with the names it gives, and so do the status namespaces.
- The dashboard Worker has `MONITORING_ENABLED`, `RESEND_API_KEY` and `ALERT_RECIPIENTS_JSON`.
- `access.previewAud` is set (a warning if not).
- The dashboard sends visitors to the Access team domain, for the application whose audience tag
  is `access.aud`.
- `/hooks/*` reaches the Worker without Access.
- The status page is public.

Doctor exits with 1 if any check fails. A status page that doesn't answer yet is a warning, since a
new install deploys it after the dashboard.
