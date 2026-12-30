# GitHub connector

The GitHub connector reads CI, Workers Builds builds, GitHub Actions deploys, [Vercel](vercel.md)
deploys, pull requests and previews for the repositories the topology reads
(`source: { connector: github }`; see [sources](../guides/topology.md#sources)). It signs in as a
private, read-only GitHub App installed only on those repositories. Until the App is set up,
repository and delivery nodes stay "Not integrated" and nothing is read.

A pull request from a fork shows its CI on the pull request, with its branch named after the fork
(`someone:main`). A fork's runs never count as the default branch's CI, a deploy or a check, and its
commits never appear among the repository's changes, whatever it names its branch or workflows.

Run the commands here from your install's folder. Once a build has run, `npx wrangler secret put`
finds the dashboard Worker by itself; before then, add `--name <name>` with your Worker's name.
Examples use `ops.example.com` for the dashboard, `status.example.com` for the status page and
`notify.example.com` for alert email, as in the install guide: use your own.

## One-time setup

1. **Create the App.** On GitHub, open **Settings → Developer settings → GitHub Apps → New GitHub
   App** (under your account, or the organisation that owns the repositories).
   - **Name:** anything unique, such as `infrared-<your name>`. **Homepage URL:** the dashboard.
   - **Webhook:** active, URL `https://ops.example.com/hooks/github`. Generate a long
     random secret (`openssl rand -hex 32`) and paste it as the **Webhook secret**; keep it for
     step 4.
   - **Repository permissions, all Read-only:** Actions, Checks, Commit statuses, Deployments, Pull
     requests.
     Metadata is added automatically. Leave every other permission, Contents included, at **No
     access**, and grant nothing under organisation or account permissions.
   - **Subscribe to events:** Check run, Deployment status, Pull request, Status, Workflow run.
   - **Where can this GitHub App be installed?** Only on this account.
2. **Generate a private key** on the App's page and note its **App ID**. GitHub's key is PKCS #1;
   Web Crypto needs PKCS #8, so convert it once and delete the original:

   ```sh
   openssl pkcs8 -topk8 -nocrypt -in downloaded-key.pem -out github-app-key.pem
   ```

3. **Install the App** (**Install App** on its page) and choose **Only select repositories**: the
   repositories in the topology, and no others.
4. **Set the secrets.** The App ID isn't secret, but it's set the same way so the install's
   settings carry no account details:

   ```sh
   npx wrangler secret put GITHUB_APP_ID
   npx wrangler secret put GITHUB_APP_PRIVATE_KEY < github-app-key.pem
   npx wrangler secret put GITHUB_WEBHOOK_SECRET
   ```

   Then delete `github-app-key.pem`. Until `GITHUB_WEBHOOK_SECRET` is set, `/hooks/github` returns
   404; until the App ID and key are set, nothing is read.

5. **Check it.** The webhook sits under the `/hooks/*` Access bypass from step 5 of
   [installing](../install.md), so Access doesn't change.
   On the App's **Advanced** tab, redeliver the `ping` GitHub sent on creation and confirm it got a
   204: anything else (such as a challenge page) means a Cloudflare security setting is stopping
   GitHub's deliveries. Within 15 minutes the GitHub tile on the System page's Sources tab shows
   the App's last read and, opened, each repository and the last webhook.

A [Cloudflare rate-limiting rule](https://developers.cloudflare.com/waf/rate-limiting-rules/) on
`/hooks/*`, such as 120 requests a minute per IP, limits what an unsigned flood can cost; every
request without a valid signature is refused before anything in it is parsed or stored.

## The credential guard

Every read first reads the installation's permissions back from GitHub, and the permissions of each
token it mints. Anything beyond the manifest (`src/shared/connectors.ts`), any write, or a missing
permission stops the connector, and its tile on the Sources tab says why: for example "Has
contents: read, beyond its manifest". Remove the extra permission on the App's page, and accept the
change on the installation if GitHub asks; the next read starts within 15 minutes, or at once,
since the installation's change sends a webhook.

## Rotating and revoking

- **Private key:** generate a new key on the App's page, convert it, `wrangler secret put
GITHUB_APP_PRIVATE_KEY`, then delete the old key on GitHub.
- **Webhook secret:** set a new secret on the App's page and with `wrangler secret put
GITHUB_WEBHOOK_SECRET` straight after; deliveries in between are refused, and the next read fills
  them in.
- **Revoke everything:** uninstall the App, or delete it. Installation tokens last an hour at most
  and are never stored.
- **Turn it off without revoking:** `npx wrangler secret delete GITHUB_APP_PRIVATE_KEY` and
  `GITHUB_WEBHOOK_SECRET`. What was read stays for 90 days.
