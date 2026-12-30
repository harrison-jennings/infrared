# The report API

A reporter sends each report as a signed `POST` to `/hooks/events/{reporter}` on the dashboard's
address, with a JSON body. Setting up a reporter, and code that signs a report from a shell, a
Worker or Node, are in [reporting](../guides/reporting.md).

## Signature

Every report carries one header:

```
Infrared-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>" keyed by the key>
```

`t` is when it was signed. A report signed more than 5 minutes from infrared's clock is refused, so
a captured report can't be replayed later. The key is the reporter's `REPORT_KEY_<ID>` secret, or,
while a key is being rotated, `REPORT_KEY_<ID>_PREVIOUS`.

## Reports

A report is a JSON object of at most 8 KB. Fields are checked strictly: an unknown field, a wrong
type or a malformed value refuses the whole report.

**A run** (`"type": "run"`), on a repository or delivery node:

| Field       | Required | What it is                                                                                              |
| ----------- | -------- | ------------------------------------------------------------------------------------------------------- |
| `id`        | Yes      | The reporter's own ID for the run, such as a pipeline ID. Letters, digits, `._:-`; up to 128 characters |
| `node`      | Yes      | The node's ID in the topology                                                                           |
| `kind`      | Yes      | `ci`, `build`, `deploy`, `check` or `scheduled`                                                         |
| `name`      | Yes      | What ran, such as a job's name; its first line is kept, up to 200 characters                            |
| `state`     | Yes      | `queued`, `running`, `passed`, `failed`, `cancelled` or `skipped`                                       |
| `number`    | No       | The run's own number, such as a pipeline's #42                                                          |
| `branch`    | No       | The branch it ran on                                                                                    |
| `commit`    | No       | The commit it ran for: 7 to 40 hex characters                                                           |
| `startedAt` | No       | When it started, ISO 8601 with a zone, such as `2026-12-06T01:58:00Z`                                   |
| `endedAt`   | No       | When it ended, likewise                                                                                 |
| `url`       | No       | Where to see it: an `https:` link                                                                       |
| `errors`    | No       | Up to three error lines for a failure; each one's first line, up to 300 characters                      |
| `version`   | No       | A version it produced                                                                                   |

A deploy's newest run is its delivery's status line, and a repository's newest CI run is its own.

**A version** (`"type": "version"`), on a runtime node:

| Field        | Required | What it is                                                     |
| ------------ | -------- | -------------------------------------------------------------- |
| `id`         | Yes      | The reporter's own ID for the deploy that made it live         |
| `node`       | Yes      | The runtime node's ID                                          |
| `version`    | Yes      | The version, as the platform names it, up to 128 characters    |
| `commit`     | No       | The commit it was built from                                   |
| `deployedAt` | No       | When it went live; the report's signed time when it's left out |

The newest version is the runtime's status line, with its commit.

**A heartbeat's run** (`"type": "heartbeat"`), for a heartbeat that names this reporter:

| Field       | Required | What it is                                                                         |
| ----------- | -------- | ---------------------------------------------------------------------------------- |
| `id`        | Yes      | The reporter's own ID for this run, the same when it starts and ends               |
| `heartbeat` | Yes      | The heartbeat's ID in the topology                                                 |
| `state`     | Yes      | `started`, `passed` or `failed`                                                    |
| `errors`    | No       | Up to three error lines for a failure; each one's first line, up to 300 characters |

Send `started` as the job begins (optional; it gives the run's duration), then `passed` or
`failed`. infrared times them by when they arrive, not by the reporter's clock. A report counts
towards the run due most recently (or a minute from now, for a fast clock); for `every`, towards the
next one when it isn't due yet. Give each run its own `id`, such as the scheduled time: a run's
later reports find it by its `id`. Once a due run has passed, another run reporting into it, such
as a manual run, is accepted but changes nothing; a missed or failed run's rerun takes its place.

Text is kept as written, only cut to length, and passes through only as data. Under
`privacy: minimal`, error lines aren't kept.

### IDs and duplicates

A run reports its start and its finish under one `id`: the same `id` with a new `state` updates the
run, and an older report never overwrites a newer one (by their signed times). The same `id` and
`state` again is a duplicate, and changes nothing. A version's `id` is reported once. A heartbeat's
run works like a run: `started`, then `passed` or `failed`, under one `id`.

## Answers

| Status | Body                                                  | When                                                                                                                                                 |
| ------ | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 202    | `{"status":"accepted"}`                               | Stored                                                                                                                                               |
| 200    | `{"status":"duplicate"}`                              | The same report again: nothing changed                                                                                                               |
| 400    | `{"error":"<code>"}`                                  | `not_json`, `unknown_type`, `unknown_field`, `missing_field`, `invalid_field`, or `out_of_scope` for a node or heartbeat this reporter doesn't write |
| 401    | None                                                  | A missing or wrong signature, or one signed more than 5 minutes away                                                                                 |
| 404    | None                                                  | No such reporter, or its key isn't set                                                                                                               |
| 405    | None                                                  | Not a `POST`                                                                                                                                         |
| 413    | None                                                  | Over 8 KB                                                                                                                                            |
| 429    | `{"error":"rate_limited"}` or `{"error":"daily_cap"}` | Over 60 a minute, or the reporter's daily cap                                                                                                        |

A refusal never echoes the body. A report that fails is safe to send again.

## Limits

- **Nothing touches the database before the signature passes**, so junk costs only a Worker
  request, and a report with a wrong signature isn't counted anywhere.
- **60 a minute per reporter**, through the Rate Limiting binding. It's approximate (counted per
  Cloudflare location), which is enough against a looping script.
- **A daily cap per reporter**, 1,000 by default (`dailyCap`, up to 10,000), counted exactly in D1
  with duplicates included.
- **A WAF rate limiting rule** on `/hooks/*`, by IP, adds a layer in front of the Worker. Cloudflare's
  Free plan includes one.

Each reporter's accepted, duplicate and refused reports are counted per UTC day and kept 90 days.
The **Report it yourself** card on the System page's Sources tab shows them, with its last report
and its last refusal's reason (never the body).
