# Cost and usage

infrared runs on the Cloudflare **Workers Paid** plan (US$5 a month) and uses a small share of what
that plan includes: a few percent of each allowance with six monitors. For most accounts it adds
nothing to the plan's minimum charge.

## What you'll pay

| Service                     | What it's for                                           | What it costs                                                             |
| --------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------- |
| Cloudflare **Workers Paid** | Running infrared: Workflows, D1, KV and CPU time        | US$5 a month for the whole account, which your other Workers share        |
| A domain on Cloudflare      | The dashboard's and status page's addresses             | What you already pay for the domain                                       |
| Cloudflare **Zero Trust**   | Access in front of the dashboard                        | Nothing: the free plan covers up to 50 people                             |
| **Resend**                  | Alert email                                             | Nothing: the free plan stops at its limits rather than billing            |
| GitHub, if you use it       | The GitHub connector, and deploying with Workers Builds | Nothing for the App; the install repository can be private                |
| Cert Spotter                | Certificates                                            | Nothing without a key, for personal use; a paid SSLMate key for other use |
| A watchdog service          | Alerting when infrared stops (optional)                 | Better Stack, Healthchecks.io and Cronitor all have free plans            |

**Could it cost more than US$5?** On Workers Paid, usage past what the plan includes is billed rather
than refused. infrared aims to use under 30% of each allowance, and with six monitors it uses a few
percent, so on its own it stays well inside. What counts is the whole account: if your other Workers
already use most of an allowance, infrared's share adds to theirs. The **Usage today** card shows
infrared's share each day, and the [account-level safeguards](#account-level-safeguards) below warn
you before anything is billed.

The rest of this page is for checking those figures: what infrared uses, how it was measured, and
what keeps it bounded.

The numbers on this page live in [`src/shared/budget.ts`](../src/shared/budget.ts) and are covered
by tests, so documentation and enforcement can't drift apart.

## Why Workers Paid

Two things need it:

- **The scheduler.** Each minute's cycle is a Workflow instance started by the Workflow binding's
  `schedules` entry, which only Workers Paid offers. Workflows give each cycle a durable step with a
  retry inside its minute, one instance per minute, and a record of every run.
- **CPU time.** The Free plan allows 10 ms of CPU per invocation. Measured on 9 December 2026 with
  six monitors, a cycle used 26 ms typically, 103 ms at the 99th percentile and 163 ms at most,
  and it grows with monitors, heartbeats and content checks. Starting cycles from a Cron Trigger
  instead wouldn't help: the same work would exceed the same limit, and a cut-off cycle means missed
  checks or false alarms.

On Workers Paid, usage beyond the included amounts is billed rather than refused. infrared keeps
its own usage well inside them.

## What infrared uses

The **Usage today** card, on the System page's Usage tab, compares what infrared counted today with a day's share of
each monthly allowance (the monthly amount divided by 30). The allowances belong to the whole
account, so other Workers draw on them too.

| Allowance       | Workers Paid includes | A day's share | infrared, six monitors             |
| --------------- | --------------------- | ------------- | ---------------------------------- |
| Workflow steps  | 500,000 a month       | 16,667        | about 2,500 (15%)                  |
| Requests        | 10 million a month    | 333,333       | about 7,200 with a tab open (2%)   |
| D1 rows written | 50 million a month    | 1,666,667     | about 38,800 (2%)                  |
| D1 rows read    | 25 billion a month    | 833,333,333   | about 530,000 with a tab open      |
| CPU time        | 30 million ms a month | 1,000,000 ms  | about 70,000 ms (7%)               |
| KV writes       | 1 million a month     | 33,333        | about 1,540 (5%)                   |
| KV reads        | 10 million a month    | 333,333       | about 1,540 plus page cache misses |

The public status page adds one KV write a minute for its snapshot, one every 15 minutes for its
daily history, and the D1 reads to rebuild that history: about 8,640 rows a listed service, so
around 4 million rows a day for five services, under 1% of a day's share. The page itself is
cached at the edge for a minute, so its KV reads stay low however many people visit.

The watchdog, once `WATCHDOG_URL` is set, adds one outbound request a cycle (1,440 a day; outbound
requests aren't billed) and nothing else: its answer goes on the cycle's own `cycles` row, which is
written anyway.

Provider status adds one Workflow instance and step every 5 minutes (288 a day), one outbound
request per status page read (three for a default install, one more each for Vercel, Netlify and
Google Cloud when a node depends on them, and one for each provider the topology declares), and two rows written (the feeds' freshness and the usage counters) plus
whatever changed, which is nothing on most reads. Reading Cloudflare's and Google Cloud's feeds
(about 220 KB and 290 KB of JSON) is the largest CPU cost it adds, so Google Cloud's is read only
when a node depends on it. Vercel's and Netlify's are small (about 22 KB and 16 KB in December 2026). When the topology has listing nodes, each provider read takes a second
step for them (288 a day): one request per listing to its marketplace's public API, and two rows
written (the connector's state and the usage counters), plus a listing's row when what it lists
changes. While a listing hasn't the newest release, loading the map also reads its delivery's recent
runs, one D1 query for each such delivery. The Marketplace's answer lists every version an extension
has had, so it's capped at 2 MB. When the topology lists domains, each provider read takes one more step (288 a day) that
reads the connector's state and, most often, asks nothing. Every 6 hours it asks Cloudflare's
resolver for each domain's name servers and one or two questions per monitored host (about 15
requests for one domain with six hosts), and once a day IANA's bootstrap file (about 70 KB) and one
RDAP request per domain. It writes the usage counters each run, and the connector's state and a
domain's row only when it asks and something changed. The same step reads certificates for each
enabled monitor's HTTPS host, so it runs whenever there's one, listed domains or not: once a day,
two requests per host to Cert Spotter (12 for six hosts, never more than 60 in an hour), and a row
only when a host's certificate changes. The usage projection counts the step like a listings step,
which overstates its rows.

The GitHub connector adds one Workflow instance every 15 minutes (96 a day), which takes a step
only once the App is set up and the topology reads GitHub. Each read sends about 40 requests
to `api.github.com` for six repositories and a handful of open pull requests (about 4,000 a day;
outbound requests aren't billed), and writes two rows about itself plus whatever changed. Webhooks
add a few hundred requests a day, each writing its delivery ID, a run or two and, at most once a
minute, the time of the last delivery. A read uses about 75 ms of CPU (134 ms at most), and a
webhook about 2 ms.

Reports ([reporting](guides/reporting.md)) are requests like the dashboard's, counted on the card's
Requests line and paced from today's rate. Each one that passes its signature writes about four
rows: its ID, the run or version, its reporter's daily count and the usage counters (its reporter's
state is a fifth). A report signed with the wrong key is refused before the database is touched.
Each reporter's daily cap bounds the rest: at the default 1,000 a day, 20 reporters could add 20,000
requests (6% of a day's share) and about 100,000 rows written (6%). A report's CPU is an HMAC, a
validation and a batch of writes: about 6 ms, and 10 ms at most, in the reports received so far.

Heartbeats ([heartbeats](guides/topology.md#heartbeats)) add no Workflow steps or requests of their own:
the monitoring cycle judges them in its existing step. Each cycle reads one indexed row per
heartbeat that has reported, in one batch, and writes a row only when a run is missed. A heartbeat's
report reads up to three rows and writes one. At the limit of 50 heartbeats, judging reads about
72,000 rows a day, well under 1% of a day's share.

Measured on 9 December 2026 with six monitors, two heartbeats and one listed domain, from Workers
observability over a whole day, with every invocation recorded:

| Invocation                                   | Runs a day | Typical | 99th percentile | At most | A day     |
| -------------------------------------------- | ---------- | ------- | --------------- | ------- | --------- |
| Monitoring cycle                             | 1,440      | 26 ms   | 103 ms          | 163 ms  | 44,900 ms |
| Provider read, with domains and certificates | 288        | 42 ms   | 92 ms           | 95 ms   | 13,400 ms |
| GitHub read                                  | 96         | 75 ms   | 134 ms          | 134 ms  | 7,600 ms  |
| Cloudflare read                              | 96         | 20 ms   | 51 ms           | 51 ms   | 2,100 ms  |

That's about 68,000 ms a day before the dashboard. Its requests typically take 1 to 20 ms each
(the map's topology is the largest) and added up to 18,000 ms on a day of heavy use, so a day is
about 70,000 to 90,000 ms: 7% to 9% of a day's share. The cycle's slower runs are spread through the
hour, not tied to one periodic step. Heartbeat judging, notices, the watchdog ping, and the
domains and certificates step in the provider read raised the scheduled runs' CPU time from about 55,000 ms
a day on 4 December; on 29 November a cycle used 20 ms typically and a provider
read 26 ms.

Requests are one Workflow instance a minute for monitoring, one every 5 minutes for provider status,
one every 15 minutes each for the GitHub and Cloudflare reads (plus a Cloudflare read
after each production deploy), GitHub's webhooks, and the dashboard's API requests while a tab is
open. The Cloudflare read sends three requests per Worker (about 1,700 a day for six Workers;
outbound requests aren't billed) and writes only what changed. The Control Room also asks every 10 seconds, while it's visible,
whether delivery records changed (one indexed read), so a webhook shows within seconds: about
8,600 requests a day for a tab open all day, under 3% of the included 10 million a month.
CPU time isn't on the card, because a Worker can't measure its own CPU; the figure comes from
Cloudflare's analytics.

**infrared's target** is to stay under 30% of each allowance, so the account's other Workers keep
the rest. A tested rule holds the default install inside it even at the monitor limit, counting
every Workflow step as retried once. On the card, a line heading past 30% of a day's share is marked
**High**, and one running more than
15% above the pace the topology implies is marked **Above pace**.

### Alert email

Alert email goes through Resend. On Resend's Free plan, sending stops at 100 emails a day or
3,000 a month, so it can never be billed. infrared caps itself at **100 alert emails per UTC day**
by default, across all recipients, so emails it holds back show as suppressed rather than as
Resend's refusals. Set `safety.dailyAlertEmailCap` in the topology to change it: lower if the Resend
account sends other email too, higher (up to 1,000) on a paid Resend plan. Reached every day of a
31-day month, the default cap would pass Resend's monthly 3,000, and Resend would refuse the rest.

### Account-level safeguards

Set these in the Cloudflare dashboard; infrared can't set them for you:

- an account-wide **budget alert** (email only, never blocks usage);
- a **Workers usage alert** on Standard requests, set far below the included 10 million a month, so
  abnormal traffic is noticed before it costs anything;
- no blocking Workers spending limit, because one would stop every Worker on the account, including
  unrelated public sites.

## How usage is bounded

This section describes the design. [Enforced today](#enforced-today) lists the safeguards that are
active in the current code.

**One durable step per cycle.** Each one-minute cycle is one Workflow instance with a single
`step.do()`, so steps scale with cycles (1,440 a day), not with monitors. The step retries at most
once: 2,880 a day in the worst case.

**Monitor limit from cycle timing.** A cycle must finish inside its minute, even if every check
times out. A Worker can wait on six outbound connections at once, so checks run in waves of six,
and each check takes at most 10 seconds, redirects and body included. Checks get 40 seconds of the
minute, leaving the rest for storing results, sending alerts, the daily cleanup and the watchdog
ping (at most 5 seconds). That gives a limit of 24 enabled monitors: `6 × (40 s ÷ 10 s)`. It is
also the default; `safety.maxEnabledMonitors` can only lower it, and the schema rejects anything
above 24. Cost isn't the limit: each monitor adds about 0.26% of a day's included D1 writes.

**Compact D1 writes.** The projection assumes one check-result row and one 15-minute summary update
per monitor per cycle, three bookkeeping rows per cycle (the latest cycle, the cycle's own record
and the day's usage counters) and the matching retention deletes once history is in steady state.
Incident and notification writes, and the partial index on failed checks, are negligible under
normal conditions. At the limit of 24 monitors that is about 111,700 rows a day, 7% of a day's
share.

**Usage counted by infrared.** Each cycle adds what it used to one row of counters for the day:
step attempts, checks, outbound requests, and the rows D1 reports reading and writing. Each API
request that touches the database adds its own rows read and written in one more upsert, after the
response is sent. An open dashboard makes three or four such requests a minute, plus six from the
Control Room's check for changed delivery records, so a tab open all day adds up to about 14,000
writes, under 1% of the included 50 million a month. These are running totals, not billing data: a cycle attempt that
fails before recording loses its counts.

**Bounded dashboard reads.** The dashboard reads only while a tab is open and visible. The
map's request reads every monitor's state and, for each enabled monitor, at most its 60
most recent checks by primary key: about 370 rows for six monitors. The same response draws the
Control Room's last-hour cycle history. It refreshes once per completed cycle, so an open tab reads
about 530,000 rows a day. The monitor views read 15-minute summaries rather than raw checks for 24
hours and 7 days: 96 or 672 rows per monitor, or 60 raw checks for the last hour, plus a monitor's
failures alone through a partial index. They refresh when a new cycle completes, except the
Monitors list's 7-day view, which refreshes at most every 15 minutes: about 4,000 rows each time for
six monitors.

## Current projection

For infrared's own production topology (six enabled monitors), against a day's share of what Workers Paid
includes:

| Measure                        | Projected per day | A day's share |
| ------------------------------ | ----------------- | ------------- |
| Workflow instances             | 1,824             | 333,333       |
| Workflow steps (expected)      | 2,112             | 16,667        |
| Workflow steps (worst case)    | 4,224             | 16,667        |
| Checks                         | 8,640             | —             |
| Worst-case check time (s)      | 10                | 40            |
| D1 rows written (steady state) | 33,600            | 1,666,667     |
| Alert emails (cap)             | 100               | 100           |

`npx infrared build` prints the projection whenever the topology compiles.

## Enforced today

**At build time**

- The topology compiler rejects more enabled monitors than the configured limit, and the schema
  rejects a limit above 24 and an alert cap above 1,000. It prints the worst-case check time and
  warns if a projection passes 30% of a day's included share.
- The check interval is fixed at one minute.
- A configuration test fails if the generated `wrangler.jsonc` gains R2, Durable Objects or a
  top-level Cron Trigger; if the Workflow schedule, retention or same-zone fetch flag changes; if
  the `workers.dev` route is enabled; or if the kill switch or token-like values become plain-text
  variables.
- A test fails if the default install's projection reaches 30% of any allowance.

**At runtime**

- Monitoring runs only while the `MONITORING_ENABLED` secret is exactly `true`. When it is not, a
  cycle ends before any step or request. See [the kill switch](guides/running.md#monitoring-kill-switch).
- A cycle refuses to run, without retrying, if more monitors are enabled than the compiled limit
  or the limit of 24.
- Each cycle is one Workflow instance with one durable step, retried at most once.
- Each check has a hard timeout (10 seconds by default), follows at most two redirects and reads at
  most `maxBytes` of the body.
- Each check result is one D1 row write (verified by a test), and a retried cycle writes no
  duplicates.
- Monitor state is written only when it changes, so steady operation adds no state writes beyond
  the projection. Incident writes happen only on transitions.
- A retried cycle skips monitors it has already processed, so it sends no repeat requests.

- Each incident sends one opening and one recovery email per recipient, never repeats during an
  open incident, and is limited to five recipients.
- At most the topology's daily cap of alert emails (100 by default) is sent per UTC day across all
  recipients (verified by a test); further notifications are recorded as suppressed.
- At most 20 emails are sent per cycle, one at a time; the rest wait for the next cycle. Notice
  emails for domains and certificates are sent after alerts, within the same 20 and the same daily
  cap, and each threshold only once.
- A failing email is retried at most three times.
- The Resend account stays on the Free plan with no paid overage; see
  [alert email](connectors/alert-email.md).

- Retention cleanup runs at most once per UTC day inside the existing step, deleting check results
  after 30 days and notification records after 90, in bounded batches. This keeps storage flat and
  matches the retention deletes in the projection.
- `/api/system/budget` serves the projection computed from the compiled topology, with the included
  amounts and safeguards. It never calls a billing API.
