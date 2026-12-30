# Alert email

Alerts are sent through [Resend](https://resend.com), from the sender in `infrared.jsonc`. Setting
up the sending domain, its key and the recipients is in steps 3 and 6 of [installing](../install.md).

Run the commands here from your install's folder. Once a build has run, `npx wrangler secret put`
finds the dashboard Worker by itself; before then, add `--name <name>` with your Worker's name.
Examples use `ops.example.com` for the dashboard, `status.example.com` for the status page and
`notify.example.com` for alert email, as in the install guide: use your own.

`ALERT_RECIPIENTS_JSON` is a JSON array of up to five recipients. Each is an address, or an address
with a label the dashboard shows in place of "Recipient 1":

```json
[{ "email": "you@example.com", "label": "Personal inbox" }, "team@example.com"]
```

A label is 1 to 60 characters and can't contain `@`. Each email keeps the label it was sent under,
so changing the list later doesn't relabel past emails.

## Times

Emails give times in the topology's `alertEmail.timeZone`, an IANA time zone, and in UTC when it's
left out. The status page's time zone doesn't change them. The build checks the zone; if the Workers
runtime doesn't know it, as can happen with a newly added or renamed zone, emails give UTC instead
and the Worker's logs say `time_zone_unknown`.

- In the body, each time names its zone and has UTC beside it: "21 Nov 2026, 7:15 pm AEDT ·
  08:15 UTC". In UTC, the time is given once.
- The preview line in the inbox and a heartbeat's subject give the time of day with the zone's
  abbreviation: "Opened 7:15 pm AEDT", "Missed: Nightly backup (due 3:17 am AEDT)".
- A zone with no abbreviation in English shows its offset from UTC instead, such as `GMT+9` for
  `Asia/Tokyo`.
- Domain expiry dates are the registry's, in UTC.

See [alert email times](../guides/topology.md#alert-email-times) in the topology guide.

## Delivery events (delivered, opened, bounced)

Resend reports what happened to each email through a signed webhook to `/hooks/resend`. The
sending-only API key can't read delivery status, so infrared never asks; Resend tells it. Without
this, emails show as sent or failed only.

1. **Let Resend reach the webhook.** In Cloudflare Zero Trust, add a **separate** self-hosted Access
   application for `ops.example.com` with the path `hooks/*`, holding one **Bypass** policy for
   **Everyone**, if step 5 of the install guide hasn't already. Don't add the policy to the dashboard's
   application: its policies cover the whole site. Access picks the most specific application for each request, so only
   `/hooks/` paths are exempt: the webhook, which refuses any request without a valid signature,
   and the [failure drill's](../guides/running.md#failure-drill) target.
2. **Create the webhook.** In Resend, add a webhook for
   `https://ops.example.com/hooks/resend` with the events `email.delivered`,
   `email.opened` and `email.bounced`. Copy its signing secret (it starts `whsec_`).
3. **Set the secret:**

   ```sh
   npx wrangler secret put RESEND_WEBHOOK_SECRET
   ```

   Until it's set, `/hooks/resend` returns 404.

4. **Turn on open tracking** for your alert domain in Resend's domain settings, if you
   want opens. Resend adds a tracking pixel to each email; mail apps that load images through a
   proxy (such as Apple Mail) can report opens that didn't happen, so treat "opened" as a hint.

The System page's Alerts tab shows whether delivery events are on. To rotate the secret, roll it in
Resend and set the new one with `wrangler secret put`.

Keep the Resend account on the Free plan with no paid overage: when its quota is exhausted, Resend
stops sending rather than billing. infrared's own cap matches Resend's Free daily quota of 100, so
it holds later alerts back and reports them as suppressed. Notice emails, for domains and
certificates, count toward the same cap. Set `safety.dailyAlertEmailCap` in the
topology to change it: lower if the Resend account sends other email, higher on a paid Resend plan.

## Routine changes

- **Change recipients:** `npx wrangler secret put ALERT_RECIPIENTS_JSON` with a new JSON array of up
  to five recipients, labelled or not. `[]` turns alert email off while monitoring continues.
- **Rotate the API key:** create a new sending-only key in Resend, run
  `npx wrangler secret put RESEND_API_KEY`, then revoke the old key in Resend.

## When an alert does not arrive

Open the incident page (or `GET /api/incidents/<id>`) and check its email alerts:

| Status       | Meaning                                                                                  |
| ------------ | ---------------------------------------------------------------------------------------- |
| `pending`    | Queued or waiting to retry; delivered on a later cycle                                   |
| `sent`       | Accepted by Resend. Without delivery events, check Resend's logs and the spam folder     |
| `delivered`  | The recipient's mail server accepted it; if it isn't in the inbox, check the spam folder |
| `opened`     | Opened at least once (a hint: some mail apps report opens that didn't happen)            |
| `bounced`    | Refused by the recipient's mail server; check the address in `ALERT_RECIPIENTS_JSON`     |
| `suppressed` | Not sent because the daily cap (100 by default) was reached (`daily_cap`)                |
| `failed`     | Not sent; the failure code says why                                                      |

Common failure codes: `invalid_recipients`, `missing_api_key`, `invalid_sender` and
`invalid_dashboard_origin` (fix the secret or variable); `validation_error` (often an unverified
domain); `daily_quota_exceeded` or `monthly_quota_exceeded` (Resend quota); `recipient_removed`
(the recipient list shrank before delivery). Transient errors such as `rate_limit_exceeded`,
`application_error` and `network_error` are retried up to three times.
