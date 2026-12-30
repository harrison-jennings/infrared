# Running infrared

Day to day: turning monitoring off and on, the watchdog that notices if infrared stops, rolling
back, rehearsing an incident with the failure drill and checking infrared's own health. Setting
an install up is in [installing](../install.md), and the connectors in
[connectors](../connectors/README.md).

Run the commands here from your install's folder. Once a build has run, `npx wrangler secret put`
finds the dashboard Worker by itself; before then, add `--name <name>` with your Worker's name.

## Monitoring kill switch

Scheduled checks run only when the `MONITORING_ENABLED` secret is exactly `true`. Any other value,
or no value, stops checks without redeploying: each cycle ends immediately, uses no Workflow steps
and sends no requests.

```sh
# Turn monitoring off
npx wrangler secret put MONITORING_ENABLED   # enter: false

# Turn it back on
npx wrangler secret put MONITORING_ENABLED   # enter: true
```

Provider status keeps being read every 5 minutes while monitoring is off: it only reads public
status pages, and sends nothing.

It is a secret rather than a plain variable so that a deploy never overwrites it. Deploys fail if it
has never been set, because it is listed in `secrets.required`.

## Watchdog

An outside heartbeat service alerts when infrared stops: each completed cycle pings it once. It's
off until `WATCHDOG_URL` is set.

### One-time setup

1. Create a heartbeat in the service. In Better Stack: Uptime › Heartbeats › Create heartbeat, with
   an expected frequency of 1 minute and a grace period of 5 minutes, and choose who it alerts.
   Healthchecks.io and Cronitor work the same way.
2. Copy its URL, then set it on the Worker. The URL is the credential, so it's a secret:

   ```sh
   npx wrangler secret put WATCHDOG_URL   # enter the heartbeat's https URL
   ```

3. Within a minute, the System page's Watchdog tile reads Pinging, and the service shows the
   heartbeat as up.

### Pausing and turning it off

Turning monitoring off with the [kill switch](#monitoring-kill-switch) stops the pings, so the
service alerts after its grace period. Pause the heartbeat in the service first when that's
planned. `npx wrangler secret delete WATCHDOG_URL` turns the watchdog off; delete the heartbeat in
the service too, or it alerts.

### When the tile says No answer or Got a status

The last ping in the hour wasn't answered with a 2xx. The cycle itself ran; only the ping failed.
Check the heartbeat still exists in the service (a deleted one answers 404) and that the URL in
the secret is current. A one-off No answer is usually a slow network and clears on the next cycle.

## Rollback

**Code.** The durable fix is to go back to the earlier release: lower the `getinfrared` version in
`package.json` and merge, and Workers Builds deploys it. To restore service sooner, roll the
Worker back to an earlier version first:

```sh
npx wrangler deployments list --name <name>    # recent deployments and their version IDs
npx wrangler rollback <version-id> --name <name> --message "Roll back <reason>"
```

Or, in the Cloudflare dashboard, open **Workers & Pages → <name> → Deployments** and choose
**Rollback** on a version. A rollback switches code only: D1, secrets and the Workflows' schedules
are unchanged. Migrations only ever add tables and columns, so earlier code keeps working against
a newer schema.

**Database.** D1 Time Travel can restore the production database to any minute in the last 30
days. A restore overwrites the database in place and cancels queries in flight, so:

1. Turn monitoring off (see [the kill switch](#monitoring-kill-switch)), so no cycle writes during
   the restore.
2. Find the moment to restore to, then restore, with the database name from `infrared.jsonc`:

   ```sh
   npx wrangler d1 time-travel info <database> --timestamp="2026-11-22T08:00:00Z"
   npx wrangler d1 time-travel restore <database> --timestamp="2026-11-22T08:00:00Z"
   ```

   Keep the bookmark the restore prints: restoring to it undoes the restore.

3. If the restored point predates a migration, apply migrations again with `npx infrared migrate`.
4. Turn monitoring back on. Monitor state, incidents and checks resume from the restored point;
   anything that happened after it is gone, including emails sent since.

## Failure drill

The drill rehearses a real incident end to end, without touching any real site. It's built into
infrared, not part of the topology (the compiler reserves its ID, `failure-drill`).

1. **Simulate an incident.** In the **Test zone** on the System page's Alerts tab, choose
   **Simulate incident** and confirm. The drill's monitor and project now appear everywhere a real
   one would, marked "Drill", with a banner across the app. Its target, infrared's own
   `/hooks/drill`, fails; after two failed checks an incident opens, and the alert email, marked as
   a drill, goes to every recipient. Watch it go from sent to delivered (and opened, when you open
   it) on the incident page.
2. **End the simulation.** Choose **End simulation**. After two passing checks the incident
   recovers and the recovery email goes out.
3. **The drill ends itself** once the incident has recovered: its monitor, project,
   incident and checks drop out of every view and figure (open incidents, the Incidents list and
   its totals, uptime). The Test zone keeps a link to the last drill's incident.

Between drills, `/hooks/drill` returns 404. A drill needs room for one more monitor under the
limit of 24, and each one sends two emails per recipient, counted towards the daily cap.

## Checking infrared's own health

`GET /api/system` reports the deployed version, the scheduler status, the last cycle and the last
retention pass.

| Scheduler status | Meaning and action                                                                                                                                                                 |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `healthy`        | Cycles are completing on schedule                                                                                                                                                  |
| `disabled`       | `MONITORING_ENABLED` is not `true`; see [the kill switch](#monitoring-kill-switch)                                                                                                 |
| `never_run`      | No cycle has completed since the database was created                                                                                                                              |
| `stale`          | No cycle has completed for over 2½ minutes. Check the Workflow's instances in the Cloudflare dashboard for errors, the D1 database's status, and whether a daily limit was reached |

The same response's `providers` lists each status feed with its last good read. A feed that
hasn't been read for 15 minutes reads Unknown, with the reason (`timeout`, `network`,
`http_status`, `too_large` or `invalid`) and how many reads in a row failed; the Provider
status Workflow's instances in the Cloudflare dashboard show each read. A provider changing its
feed's shape reads `invalid` until infrared is updated.

If the last cycle is flagged `observerSuspect`, every monitor failed the same way at once. Before
treating it as a real outage, compare with an outside uptime service and the Cloudflare status
page: the problem may be on infrared's side.
