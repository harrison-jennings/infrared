# Installing with a coding agent

A coding agent, such as Claude Code or Codex, can do most of [the install](install.md) with you: it
writes the files, runs the commands and checks each step. You still do the parts that need you:
signing in, the Cloudflare and Resend dashboards, and typing secrets.

To start, tell your agent: "Install infrared for me by following
https://infrared.harrisonjennings.au/docs/install-with-an-agent/." On the docs site, **Copy setup
prompt** at the top of the install pages copies a fuller version, with the rules below.

The rest of this page is written for the agent.

## Rules

- Do the steps in order. Run each step's check, and don't go on until it passes.
- **Stop and ask** before each step marked **The person**, and wait until they say it's done.
- Never ask for a secret in the chat, and never write one into a file. The person types the Resend
  API key into their own terminal (step 6).
- Never make the install's repository public, run `npx infrared teardown`, delete a Cloudflare
  resource or turn monitoring on without asking first.
- If a command fails, read its message, check [troubleshooting](guides/troubleshooting.md) and tell
  the person what you found. Don't work around a failed check.

## 0. Before you start

**The person** confirms, and you note the answers:

- The Cloudflare account is on **Workers Paid** (US$5 a month). If it isn't, or they aren't sure,
  stop: only they can subscribe, and infrared doesn't run without it. See [costs](costs.md).
- The dashboard and status page domains, such as `ops.example.com` and `status.example.com`, on a
  zone in that account. Neither may have a DNS record yet.
- The Zero Trust team name: the `<team>` in `https://<team>.cloudflareaccess.com`. If they haven't
  opened **Zero Trust** in the dashboard before, it asks them to choose one.
- A Resend account, and the address alerts go to.
- The Worker name (`infrared` unless they want another) and the name the dashboard greets
  (optional).

**Check:** `node --version` is 22.12 or later, and `dig +short <domain>` prints nothing for both
domains.

## 1. Start the repository

```sh
npm create infrared <folder>
cd <folder>
npm install
git init -b main && git add -A && git commit -m "Start infrared"
```

**Check:** the folder holds `package.json`, `topology.yml`, `icons/` and `AGENTS.md`, and
`npx infrared version` prints a version.

## 2. Describe what to watch

Ask the person what to watch: each project, where its code lives, what it runs on and the addresses
to check. Replace the example in `topology.yml` with it, following
[the topology guide](guides/topology.md) and [the topology reference](reference/topology.md). Put
any project icons in `icons/`. The person can also make the file in the
[topology builder](https://infrared.harrisonjennings.au/builder/) and hand it to you.

**Check:** none yet. `npx infrared build` validates it once setup has written `infrared.jsonc`
(step 5).

## 3. Alert email

**The person**, in Resend and the Cloudflare DNS dashboard, does
[step 3 of the install guide](install.md#3-prepare-alert-email): a subdomain for alerts (such as
`notify.example.com`), its DNS records set to **DNS only**, and an API key with sending access to
that domain only. They keep the key to type in at step 6 and give you the sender address, such as
`infrared <alerts@notify.example.com>`.

**Check:** the person says Resend shows the domain as verified.

## 4. Access

**The person**, in **Zero Trust → Access → Applications**, adds the two self-hosted applications in
[step 5 of the install guide](install.md#5-put-the-dashboard-behind-access): the dashboard domain
with an **Allow** policy for the people who use it, and the same domain with the path `hooks/*`
and a **Bypass** policy for **Everyone**. They give you the dashboard application's **Application
Audience (AUD) Tag**. It isn't a secret.

**Check:** the person has the audience tag.

## 5. Run setup

```sh
npx wrangler login
npx wrangler whoami
```

`wrangler login` opens a browser for **the person** to approve. If `whoami` lists more than one
account, ask which one, and set `CLOUDFLARE_ACCOUNT_ID` to its ID for every command after this.

Then run setup with every answer as an option, so it doesn't prompt:

```sh
npx infrared setup --name <name> --dashboard <dashboard domain> --status-page <status domain> \
  --display-name <greeting> --alerts-from "<sender>" --team-domain <team> --aud <tag>
npx infrared build
```

Leave out `--display-name` if the person gave no name. Setup creates two D1 databases and two KV
namespaces and writes `infrared.jsonc`; build checks `topology.yml` and shows the projected daily
usage. Fix anything build reports, then commit `infrared.jsonc` and the topology. `infrared.jsonc`
holds IDs, not secrets.

**Check:** both commands exit with 0, and `git status` shows nothing left to commit.

## 6. Alert secrets

**The person** runs this in their own terminal and pastes the Resend key at the prompt:

```sh
npx wrangler secret put RESEND_API_KEY --name <name>
```

Then set the recipients: a JSON list of up to five addresses, each optionally with a label the
dashboard shows.

```sh
echo '[{ "email": "you@example.com", "label": "Personal inbox" }]' | npx wrangler secret put ALERT_RECIPIENTS_JSON --name <name>
```

**Check:** `npx wrangler secret list --name <name>` lists `RESEND_API_KEY`,
`ALERT_RECIPIENTS_JSON` and `MONITORING_ENABLED`.

## 7. Deploy

```sh
npx infrared deploy
npx infrared deploy --status
npx infrared doctor
```

**Check:** doctor passes, apart from a warning about Previews, which step 8 clears. Then ask **the
person** to sign in at the dashboard domain: the System page should say monitoring is paused.

## 8. Protect Previews

**The person**, in **Workers & Pages**, opens the dashboard Worker's **Access** tab, protects
**Previews only** with the same policy as the dashboard, and gives you that application's audience
tag. Then:

```sh
npx infrared setup --preview-aud <tag>
npx infrared deploy
```

Commit `infrared.jsonc`.

**Check:** `npx infrared doctor` passes with no warnings.

## 9. Deploy from GitHub

Ask the person whether to create the repository for them. If they agree and `gh auth status` shows
them signed in:

```sh
gh repo create <repository> --private --source . --push
```

Otherwise they create an empty private repository, and you add it as `origin` and push `main`.

**The person** then connects both Workers to the repository in **Workers & Pages → (the Worker) →
Settings → Build**, with the commands from
[step 9 of the install guide](install.md#9-deploy-from-github), replacing the commands Cloudflare
fills in. Give them the table with the Worker names filled in.

**Check:** the person sees both Workers connected. The next push to `main` builds them.

## 10. Turn monitoring on

Ask first. Then:

```sh
echo true | npx wrangler secret put MONITORING_ENABLED --name <name>
```

**Check:** within a few minutes, **the person** sees the System page show the scheduler as healthy
and the first checks. Suggest they send a test alert with the failure drill (**System → Failure
drill**), which opens an incident and emails the recipients.

## When it's done

Tell the person the dashboard and status page addresses, and the optional extras in
[the install guide](install.md#optional-extras): delivery events, the GitHub and Cloudflare
connectors, reporters and the watchdog. Each release arrives as a pull request; see
[updating](guides/updating.md).
