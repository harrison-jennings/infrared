# Changelog

All notable changes to infrared, newest first. infrared follows
[semantic versioning](https://semver.org): before 1.0, a minor release (0.x.0) can include breaking
changes. Each release lists what to do under **Upgrading**; most need nothing beyond a deploy, which
applies any new migrations.

## Unreleased

The first release: `getinfrared`, with the `infrared` command, and `create-infrared`.

Alert and notice emails give times in the topology's `alertEmail.timeZone`, with UTC beside them,
and in UTC when it's left out.

In a public repository, a pull request from a fork can no longer pass for the default branch: its
runs and branch are named after the fork (`someone:main`) and are only ever that pull request's CI.
Vercel's statuses and previews count only when Vercel's App posted them. Webhook bodies are capped
as they're read, and a GitHub delivery whose handling failed can be redelivered.

The dashboard and the status page send HSTS. The status page shows "Status isn't available yet",
not an error, for a snapshot it can't render, and emails and the status page give UTC for a time
zone the Workers runtime doesn't know.

`getinfrared` depends on exactly the Wrangler version it was released with, not a range, so an
install deploys with the Wrangler that release was checked with.

The System page's Cycles today no longer counts one more cycle than were due, and the status
page's maintenance card no longer has a gap above its title. Its This deployment card keeps all
five facts on one row. Its Consoles link to the install's own Worker and Workflows, by the
Worker's name rather than always `infrared`, and its GitHub link is labelled as infrared's releases
and issues.

`infrared doctor` reports a status page as behind Access only when it redirects to a
`cloudflareaccess.com` host, not to any address that mentions one.
