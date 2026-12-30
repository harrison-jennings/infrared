# Limits

Every fixed limit in infrared, in one place. Most keep a cycle inside its minute or keep usage well
inside what Workers Paid includes; [cost and usage](../costs.md) explains why each is where it is.
The topology's limits are enforced when it compiles, so a topology over one fails the build rather
than misbehaving later.

## Monitoring

| What                              | Limit                                                          |
| --------------------------------- | -------------------------------------------------------------- |
| Enabled monitors                  | 24. `safety.maxEnabledMonitors` can lower it, not raise it     |
| How often each monitor is checked | Every minute, fixed                                            |
| A check's timeout                 | 10 seconds, the default and the most; `timeoutMs` can lower it |
| Redirects                         | 2, to HTTPS addresses only                                     |
| Body read for an assertion        | `maxBytes`, up to 64 KB; the rest is never read                |
| Failures to open an incident      | 1 to 10 (`incidentPolicy.failuresToOpen`), 2 by default        |
| Passes to recover it              | 1 to 10 (`incidentPolicy.successesToRecover`), 2 by default    |
| A monitor's URL                   | 2,048 characters                                               |

The failure drill adds a monitor while it runs, so it needs fewer than 24 enabled.

## The topology

| What                             | Limit         |
| -------------------------------- | ------------- |
| Heartbeats                       | 50            |
| Reporters                        | 20            |
| Domains                          | 20            |
| Declared status pages            | 10            |
| Providers a node depends on      | 4             |
| Schedules on a node              | 6             |
| Profile links on the status page | 4             |
| An ID                            | 48 characters |
| A label                          | 80 characters |

## Alert email

| What                | Limit                                                                              |
| ------------------- | ---------------------------------------------------------------------------------- |
| Recipients          | 5                                                                                  |
| Emails a UTC day    | 100 by default, across all recipients; `safety.dailyAlertEmailCap` sets 1 to 1,000 |
| Emails a cycle      | 20; the rest wait for the next cycle                                               |
| Attempts per email  | 3                                                                                  |
| Emails per incident | One when it opens and one when it recovers, per recipient                          |

Emails held back by the daily cap are recorded as suppressed, not lost silently. Resend's free plan
has limits of its own: 100 a day and 3,000 a month.

## Reports

| What              | Limit                                                       |
| ----------------- | ----------------------------------------------------------- |
| A report's body   | 8 KB                                                        |
| Reports a minute  | 60 per reporter, approximately                              |
| Reports a UTC day | 1,000 per reporter by default; `dailyCap` sets up to 10,000 |
| Signature's age   | 5 minutes either side of infrared's clock                   |

The fields' own lengths are in [the report API](report-api.md#reports).

## Connectors and provider status

| What                                 | Limit                     |
| ------------------------------------ | ------------------------- |
| Cert Spotter requests                | 60 an hour, without a key |
| A declared status page's feed        | 2 MB                      |
| A marketplace's answer for a listing | 2 MB                      |

## How long history is kept

| What                                     | Kept for                    |
| ---------------------------------------- | --------------------------- |
| Check results                            | 30 days                     |
| 15-minute check summaries                | 90 days                     |
| Alert email records                      | 90 days                     |
| Runs, deploys, versions and reports      | 90 days                     |
| Heartbeat runs                           | 90 days after they were due |
| Provider incidents and maintenance       | 90 days after they end      |
| Incidents, their updates and notes       | Indefinitely                |
| Maintenance windows                      | Indefinitely                |
| The status page's daily history          | 90 days                     |
| Past incidents listed on the status page | 14 days                     |
| Daily usage and report counts            | 90 days                     |
| Cycle records                            | 1 day                       |
| Webhook delivery and report IDs          | 3 days                      |

Cleanup runs once a UTC day inside the monitoring cycle, with no schedule of its own, and catches up
over the following cycles if there's a lot to delete. Deleting history never closes an incident.
D1 Time Travel can restore the database to any minute in the last 30 days
([rollback](../guides/running.md#rollback)).
