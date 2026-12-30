# The public status page

The status Worker (`<name>-status`) reads the snapshot the monitoring cycle writes to KV, and serves
it at the status page domain in `infrared.jsonc`. Which services appear, and under what names, is
set in the topology (see [the format](topology.md#the-public-status-page)). `infrared setup` creates
its namespaces and `infrared deploy --status` deploys it; the page must not sit behind an Access
application (such as one for `*.example.com`).

What visitors see there is in [Using infrared](../using/status-page.md).

## When the page says it's out of date

"Last updated" turns amber after five minutes without a new snapshot. The page itself is fine; the
cycle isn't writing. Check, in order: monitoring is enabled and the scheduler is `healthy` on the
System page's Overview; then the dashboard Worker's logs for `status_snapshot_failed`.
