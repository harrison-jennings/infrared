# Cloudflare connector

The Cloudflare connector reads what the topology's Workers are serving: their deployments (including
rollbacks and deploys made outside the pipeline), resource bindings and cron schedules. Runtimes
name their Worker with `source: { connector: cloudflare, worker: <name> }`, and the topology names
the account as `cloudflare.accountId` ([sources](../guides/topology.md#sources)). It signs in with
an account-owned API token that can read only those Workers' metadata: never their code or secret
values. Until the token is set, nothing is read.

Run the commands here from your install's folder. Once a build has run, `npx wrangler secret put`
finds the dashboard Worker by itself; before then, add `--name <name>` with your Worker's name.

## One-time setup

1. **Create the token.** In the Cloudflare dashboard, open **Manage Account → Account API Tokens →
   Create Token**, then a custom token.
   - **Name:** `infrared read-only`, or anything that says what it's for.
   - **Permission:** set the scope to **Specified Workers**, select each Worker the topology's
     runtimes name and no others, and choose the role **Metadata Read-Only**. Add no other
     permission.
   - **Client IP filtering** and **TTL:** optional. A token without an expiry needs rotating by
     hand (below).
2. **Set the secret:**

   ```sh
   npx wrangler secret put CLOUDFLARE_API_TOKEN
   ```

3. **Check it.** Within 15 minutes the Cloudflare tile on the System page's Sources tab shows the
   token's last read and, opened, each Worker and "Can't read Worker code" with when the guard last
   checked.

## The credential guard

Every read first verifies the token is active. Every six hours, and on every read while it has a
problem, the guard also lists the Workers the token reaches and asks for each topology Worker's
code. A token that reaches Workers outside the topology, or that can read any Worker's code (a
Content Read-Only or broader role), stops the connector before anything is read, and its
tile on the Sources tab says why: for example "Token can read Worker code (pantry-api)". Narrow the token in
the dashboard; the next read, within 15 minutes, checks again.

The guard can't see the token's other permissions: Cloudflare doesn't let a token read its own. A
token with an extra permission, such as DNS Edit, passes it, so give it **Metadata Read-Only** and
nothing else. infrared only ever sends it GET requests.

## Rotating and revoking

- **Rotate:** roll the token in **Account API Tokens**, then `npx wrangler secret put
CLOUDFLARE_API_TOKEN` with the new value.
- **Revoke:** delete the token in **Account API Tokens**. The next read stops with "Token refused".
- **Turn it off without revoking:** `npx wrangler secret delete CLOUDFLARE_API_TOKEN`. What was read
  stays for 90 days.
