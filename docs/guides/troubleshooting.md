# Troubleshooting

Start with the System page. Its Overview says whether cycles are running and when the last one
finished, and its Sources tab says how each status feed and connector last read. Most problems show
there first.

## Nothing is being checked

The System page's Overview says why:

- **"Monitoring is paused":** `MONITORING_ENABLED` isn't exactly `true`. Set it as in
  [the kill switch](running.md#monitoring-kill-switch).
- **"Waiting for the first cycle":** no cycle has finished yet. Cycles start the minute after
  monitoring is turned on; if this stays, check the Workflow's instances as below.
- **"Monitoring has stalled":** no cycle has finished for over 2½ minutes. In the Cloudflare
  dashboard, check the Workflow's instances for errors, the D1 database's status, and whether a
  daily limit was reached.

The table of what each status means is in
[checking infrared's own health](running.md#checking-infrareds-own-health).

## A check fails, but the site works in a browser

The monitor's latest failure says why:

- **`timeout`:** no complete response within the timeout (10 seconds by default), redirects and body
  included.
- **`redirect_limit` or `unsafe_redirect`:** more than two redirects, or one to an address that isn't
  HTTPS. Point the monitor at the final address.
- **`unexpected_status`:** often a security setting answering infrared with a challenge page, such
  as a WAF rule or bot protection. infrared's checks identify themselves in the user agent
  (`infrared-monitor/1.0`), which a WAF custom rule can skip. Bot Fight Mode can't be skipped by a
  rule.
- **`assertion_failed`:** the status was fine, but the content assertion wasn't. The text may sit past
  `maxBytes`, which is all of the body a check reads. See
  [choosing an assertion](topology.md#choosing-an-assertion).

## Every monitor failed at once

When every monitor fails the same way in one cycle, a banner says "Every monitor failed the same way
in the last cycle." Before treating it as a real outage, compare with an outside uptime service and
Cloudflare's status page: the problem may be on infrared's side.

## An alert didn't arrive

Open the incident: each email shows whether it's pending, sent, delivered, bounced, suppressed by
the daily cap or failed, and why. What each one means, and what to fix, is in
[when an alert does not arrive](../connectors/alert-email.md#when-an-alert-does-not-arrive).

## A deploy fails

- **A missing secret:** deploys stop when a required secret has never been set, such as
  `MONITORING_ENABLED`. Set it with `npx wrangler secret put`, then deploy again.
- **The topology doesn't compile:** the build prints the field and why. Run `npx infrared build`
  locally to see the same message. [Validation](topology.md#validation) lists the rules.

## The status page is out of date

"Last updated" turns amber when the cycle stops writing the page's snapshot. See
[when the page says it's out of date](status-page.md#when-the-page-says-its-out-of-date).

## A connector isn't reading

Each connector's tile on the System page's Sources tab shows its last read, and says why when it
stops.

- **GitHub:** check the App is installed on the repositories the topology names, and that its
  secrets are set. See [the GitHub connector](../connectors/github.md#one-time-setup).
- **Cloudflare:** check the token is set and has the read permissions listed in
  [the Cloudflare connector](../connectors/cloudflare.md#one-time-setup).
- **Both** stop when their credential allows more than they need, and the tile names what to remove.
  See the credential guards for [GitHub](../connectors/github.md#the-credential-guard) and
  [Cloudflare](../connectors/cloudflare.md#the-credential-guard).

## A status feed reads Unknown

A feed not read for 15 minutes reads Unknown, with the reason and how many reads in a row failed. A
provider that changes its feed's shape reads `invalid` until infrared is updated. See
[checking infrared's own health](running.md#checking-infrareds-own-health).

## A report is refused

infrared's answer says why: `401` for a signature that's wrong or more than 5 minutes old, `404` for
a reporter whose key isn't set, `429` past its rate or daily cap, and `400` with a code for a body it
can't accept. Every answer is in [the report API](../reference/report-api.md#answers).

## The watchdog says No answer

The cycle ran; only the ping failed. See
[when the tile says No answer or Got a status](running.md#when-the-tile-says-no-answer-or-got-a-status).

## The Usage card says High or Above pace

**High** means a line is heading past 30% of a day's share of what Workers Paid includes. **Above
pace** means it's running more than 15% above what the topology implies. See
[cost and usage](../costs.md#what-infrared-uses).
