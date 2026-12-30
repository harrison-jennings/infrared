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
