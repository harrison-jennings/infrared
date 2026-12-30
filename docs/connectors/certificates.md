# Certificates connector

Certificates need no setup: each enabled monitor's HTTPS
host is read daily from Cert Spotter, without a key, in the same provider status Workflow step as
domains. The Certificates tile on the System page's Sources tab shows each host's last read and
certificate. Without a key, SSLMate allows "personal or evaluation" use of 100 requests an hour, per
address; infrared sends at most 60, but a Worker's outbound address is shared, so Cert Spotter may
turn a read away (HTTP 429). infrared then waits as asked, and the last certificate stands.

Run the commands here from your install's folder. Once a build has run, `npx wrangler secret put`
finds the dashboard Worker by itself; before then, add `--name <name>` with your Worker's name.

For other use, or if reads are turned away often, set an SSLMate API key (a paid plan):

```sh
npx wrangler secret put CERTSPOTTER_API_KEY
```

It's sent only to `api.certspotter.com`, as a bearer token. The tile says "SSLMate API key" once
it's set; `npx wrangler secret delete CERTSPOTTER_API_KEY` goes back to reading without one. A
refused key shows as "Cert Spotter refused the API key · HTTP 401" under each host's read.
