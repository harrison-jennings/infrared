# Updating

The System page shows the install's release, and a newer one when there is: infrared looks up the
latest `getinfrared` on npm once a day, with a plain request that sends nothing about the install.
Set `"updateCheck": false` in `infrared.jsonc` to turn it off.

To update, raise the `getinfrared` version in `package.json` (the Dependabot configuration from
`npm create infrared` offers each release as a pull request), read the release's **Upgrading**
notes in the package's `CHANGELOG.md`, then merge. Workers Builds deploys it, applying any new
migrations first. Without Workers Builds, run `npx infrared deploy`, which applies them before the
Worker changes.

To go back to an earlier release, see [rollback](running.md#rollback).

## When a release is offered

Dependabot waits 3 days after a version is published before offering it, and the configuration
from `npm create infrared` checks weekly, so a release arrives as a pull request up to about 10
days after it's published. The wait is Dependabot's default cooldown: it gives a bad release time
to be found and withdrawn before it reaches installs. Security updates aren't delayed.

To take a release sooner, raise it yourself on a branch and open a pull request:

```sh
git switch -c update-infrared
npm install getinfrared@<version>
git commit -am "Update getinfrared to <version>"
git push -u origin update-infrared
```

Once a release is 3 days old, **Check for updates** on the npm entry in the repository's
**Insights**, **Dependency graph**, **Dependabot** offers it too.

To have each release offered at the next weekly check instead, exclude `getinfrared` from the
cooldown in `.github/dependabot.yml`, under the npm entry:

```yaml
cooldown:
  exclude:
    - getinfrared
```

That gives up the wait's protection, so it suits an install that follows releases closely.
