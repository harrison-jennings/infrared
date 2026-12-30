# Reporting runs, versions and heartbeats

Some of a stack can't be read by a connector: a GitLab pipeline, a deploy script on a VPS, a
platform infrared has no connector for. Those can **report** to infrared instead, with a signed
`POST` to `/hooks/events/{reporter}`. A report tells infrared about one run (CI, a build, a deploy,
a post-deploy check or a scheduled job), about the version a runtime now serves, or about a
[heartbeat](topology.md#heartbeats)'s run. infrared stores a run or a version
as it stores a connector's records, so the node's status line, the commit trace and an incident's
"Happening at the same time" show it as they show GitHub's or Cloudflare's.

Runs and versions are context only, as connectors' records are. They never open incidents, send
email or change a project's state, and they never reach the public status page. Only a heartbeat's
own reports, and its silence, can open an incident: that heartbeat's, and nothing else.

## Setting up a reporter

1. **Name it in the topology**, and point each node it writes at it:

   ```yaml
   reporters:
     - id: ci-box # becomes /hooks/events/ci-box
       label: GitLab CI
       dailyCap: 1000 # optional; reports accepted per UTC day

   projects:
     - id: stock-api
       nodes:
         - id: stock-api-repo
           kind: repository
           label: stock-api
           tool: { name: GitLab, mark: gitlab } # hosted on GitLab, not GitHub
           source: { connector: report, reporter: ci-box } # its CI runs
         - id: stock-api-deploy
           kind: delivery
           label: Deploy
           pipeline: other
           tool: { name: GitLab CI, mark: gitlab }
           source: { connector: report, reporter: ci-box } # its deploys
         - id: stock-api-runtime
           kind: runtime
           label: stock-api
           platform: other
           tool: { name: Fly.io, mark: fly }
           source: { connector: report, reporter: ci-box } # the version it serves
   ```

   A pipeline or platform infrared has no name for is `other`, with a `tool` naming it and its
   mark (see [the topology guide](topology.md#pipelines-and-platforms-infrared-has-no-name-for)). A known one,
   such as `github-actions` or `google-cloud-run`, can be reported too.

   A reporter can write only the nodes whose source names it: runs to repository and delivery
   nodes, versions to runtime nodes. A node has one source, so a reporter can't write to a node
   GitHub or Cloudflare reads.

2. **Make a key** of 32 random bytes and set it as the Worker secret `REPORT_KEY_` followed by the
   reporter's ID in capitals, with `_` for `-`:

   ```sh
   openssl rand -hex 32   # keep this; it's the reporter's key
   npx wrangler secret put REPORT_KEY_CI_BOX
   ```

   Keys live only in Worker secrets and in the reporter's own secret store, never in the topology,
   D1, KV or logs. Until a reporter's key is set, it doesn't exist: its URL answers 404.

3. **Give the reporter the key** as a secret of its own, such as a masked CI variable named
   `INFRARED_REPORT_KEY`, and add the snippet below to it. The **Report it yourself** card,
   on the System page's Sources tab, has the snippet with this install's address and the reporter's first node
   filled in, to copy.

## On the map

A reported node's platform reads "· reported", such as "GitLab CI · reported". Its status line is
its newest report, and never stale, since reports are pushed rather than read:

- **A repository:** its newest CI run, as "CI passing", "CI failing" or "CI running".
- **A delivery:** its newest deploy.
- **A runtime:** the newest version reported, with its commit where the report gave one.

Its panel shows what was reported (a repository's CI on its newest commit, its checks and
scheduled runs; a delivery's recent deploys; a runtime's versions), with "Reported by" and the time
of its reporter's last report at the foot. Reported deploys also count in the commit trace, while
GitHub reads the project's repository, in an incident's "Happening at the same time" and in the
project's history. Commit links go to GitHub only while the project's repository is on GitHub.

The **Report it yourself** card, on the System page's Sources tab, lists each reporter: whether its key is set (never
the key), whether a previous key is still accepted and when it last signed a report, the nodes it
writes, its last report, today's accepted, duplicate and refused reports with the last refusal's
reason, and its daily cap.

## Signing

Every report carries:

```
Infrared-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>" keyed by the key>
```

The key itself never travels: it isn't in `curl`'s arguments, a proxy's logs or a CI log that prints
headers. The signature binds the body and its time, so a captured report can't be altered, and can't
be replayed once its time is more than 5 minutes from infrared's clock. Inside that window, a report
sent again changes nothing (see [IDs and duplicates](../reference/report-api.md#ids-and-duplicates)).

### From a shell

Needs `openssl` and `curl`, which GitHub's and GitLab's runners, macOS and most Linux images have:

```sh
body='{"type":"run","id":"'"$CI_PIPELINE_ID"'","node":"stock-api-deploy","kind":"deploy","name":"Deploy production","state":"passed","commit":"'"$CI_COMMIT_SHA"'","branch":"'"$CI_COMMIT_BRANCH"'"}'
t=$(date +%s)
sig=$(printf '%s.%s' "$t" "$body" | openssl dgst -sha256 -hmac "$INFRARED_REPORT_KEY" -r | cut -d' ' -f1)
curl -fsS --max-time 10 \
  -H "Infrared-Signature: t=$t,v1=$sig" -H 'content-type: application/json' \
  --data "$body" https://ops.example.com/hooks/events/ci-box
```

### From a Worker or Node

```js
async function report(body, key, url) {
  const text = JSON.stringify(body);
  const t = Math.floor(Date.now() / 1000);
  const hmac = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", hmac, new TextEncoder().encode(`${t}.${text}`));
  const v1 = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return fetch(url, {
    method: "POST",
    headers: { "Infrared-Signature": `t=${t},v1=${v1}`, "content-type": "application/json" },
    body: text,
  });
}
```

infrared publishes no package for this, to keep a supply chain out of it.

## What a report can say

The fields of each kind of report, infrared's answers and the rate limits are in
[the report API](../reference/report-api.md).

## Rotating a key

1. Set the old key as `REPORT_KEY_<ID>_PREVIOUS` and a new one as `REPORT_KEY_<ID>`. Both are
   accepted, and infrared records when the previous key last signed a report.
2. Give the reporter the new key.
3. Once nothing signs with the previous key, delete it:
   `npx wrangler secret delete REPORT_KEY_<ID>_PREVIOUS`.

To turn a reporter off, delete `REPORT_KEY_<ID>`: its URL answers 404, and what it reported stays
for 90 days.

## What a leaked key can do

Someone with a reporter's key can send fake runs and versions for the nodes whose source names that
reporter, and fake runs for the heartbeats that name it, up to its daily cap. Fake `passed` reports
can hide a heartbeat whose job has stopped, and fake `failed` reports can open its incident and
send its emails (two per incident per recipient, within the daily email cap). They can't write any
other node, open any other incident, read anything back or reach the public status page. Rotate the
key as above.
