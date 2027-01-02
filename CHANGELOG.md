# Changelog

All notable changes to infrared, newest first. infrared follows
[semantic versioning](https://semver.org): before 1.0, a minor release (0.x.0) can include breaking
changes. Each release lists what to do under **Upgrading**; most need nothing beyond a deploy, which
applies any new migrations.

## Unreleased

## 0.4.0

- **A listing says "publishing" only while the run that made the release is going.** It used to say
  so for 30 minutes after any release, even when the run had failed, and again whenever a later
  release ran. Once the run ends it now says "not listed yet" until the marketplace shows the
  version or 30 minutes pass.
- **A listing can name the `step` that publishes it.** When that step fails, the listing says it's
  behind straight away, and the others the run published aren't affected.
- **A listing's panel no longer says where a release stopped** when the listing has that release.

### Upgrading

Nothing to do beyond a deploy. To see a failed publish straight away, add `step` to your listings, as
the topology guide describes. Earlier releases refuse it, so remove it before going back to one.

## 0.3.1

- **The map's line into the last node on a path** is now solid when a connector or report reads that
  node, such as a Worker with no endpoint after it. It was dotted, or grey on phones, as if nothing
  read it. The topology builder draws it the same way.

### Upgrading

Nothing to do beyond a deploy.

## 0.3.0

- **npm's status is built in,** with its logo. A node that depends on npm, such as a delivery that
  publishes packages, names it with components such as `Package publishing`; its status is read
  only then.
- **A provider declared before infrared built it in** now builds as the built-in provider, with a
  warning that its entry under `providers` can be removed, instead of failing the build. Declaring
  a built-in provider's ID with another status page still fails.

### Upgrading

Nothing to do beyond a deploy. If the topology declares npm under `providers` with
`https://status.npmjs.org`, the build warns that the entry is ignored: remove it, and nodes that
depend on `npm` keep their status, now with npm's logo.

## 0.2.1

- **A scheduled workflow run by hand** on the default branch, or a scheduled run re-run, now counts
  as the workflow's latest result, so a fixed failure clears when it's run again rather than at
  the next scheduled run. It no longer counts as CI on its commit, and never towards how often the
  schedule runs, so a schedule that stops is still missed.

### Upgrading

Nothing to do beyond a deploy, which applies the new migration. A run by hand from before the
upgrade counts once the next reconcile rereads it, while it's among the default branch's 30 newest
runs.

## 0.2.0

- **npm listings:** a listing node can watch a package on npm, with `marketplace: npm` and its
  `package` name. Its live version is read from the npm registry with no credentials and compared
  with the project's GitHub release, as an extension's is.
- **A commit's deploy stage** no longer waits on a delivery that won't run for it, such as a build
  its watch paths skip or a workflow that runs only on tags. A delivery that hasn't started 5
  minutes after CI finished, or after the commit where there's no CI, counts as skipped, where
  before the stage waited 30 minutes from the commit.
- **Wrangler 4.177.0**, which `getinfrared` pins for builds and deploys.

### Upgrading

Nothing to do beyond a deploy. To watch a package on npm, add a listing node with
`marketplace: npm` and its `package`, fed by the delivery that publishes it, as in
[the topology guide](https://infrared.harrisonjennings.au/docs/guides/topology/).

## 0.1.0

The first release: `getinfrared`, with the Workers, the web app, the D1 migrations and the
`infrared` command, and `create-infrared`, which starts a new install with `npm create infrared`.

- **A live map of each project,** from commit and CI to deploy, runtime and live address, with each
  address checked every minute and what providers' status pages report beside each node.
- **Incidents:** two failures in a row open one, with an alert email when it opens and when it
  recovers, what infrared saw, where to look, and the deploys, commits and provider incidents on
  that endpoint's path.
- **Connectors:** a GitHub App, a Cloudflare token, the VS Code Marketplace and Open VSX, and
  signed reports for anything else.
- **Heartbeats** for scheduled jobs, **domain and certificate** checks, a **public status page**
  with incident updates and planned maintenance, and **uptime** over 30 and 90 days with exports.
- **It watches itself:** an outside heartbeat service hears from every cycle, and a failure drill
  rehearses the whole path.

### Upgrading

Nothing to do: this is the first release.
[The install guide](https://infrared.harrisonjennings.au/docs/install/) starts a new install.
