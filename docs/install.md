# Installing infrared

This guide takes you from nothing to your own infrared: a private dashboard behind Cloudflare
Access, monitoring every minute, alert email through Resend and an optional public status page, all
in your Cloudflare account. It takes about an hour, most of it waiting for DNS and email
verification. A coding agent can do most of it with you: see
[installing with a coding agent](install-with-an-agent.md).

Your install is a small repository of your own. It holds three things you write
(`infrared.jsonc`, `topology.yml` and `icons/`) and depends on the `getinfrared` package for
everything else. [The infrared command](reference/cli.md) builds and deploys it. What the install protects,
who it trusts and what's left to you are in [security](reference/security.md).

## Before you start

- **A Cloudflare account on the Workers Paid plan.** infrared uses Workflows, D1 and KV within what
  Workers Paid includes, aiming for under 30% of each so your other Workers keep the rest. See
  [cost and usage](costs.md).
- **A domain on that account**, for the dashboard (such as `ops.example.com`) and the status page
  (such as `status.example.com`). Neither name may have a DNS record yet: the first deploy creates
  them.
- **Cloudflare Zero Trust**, with a team name. Opening **Zero Trust** in the dashboard for the
  first time asks for one; the free plan covers up to 50 people. Your team domain is
  `https://<team>.cloudflareaccess.com`.
- **A [Resend](https://resend.com) account** for alert email. The free plan is enough.
- **Node.js 22.12 or later** and npm.

## 1. Start the repository

```sh
npm create infrared my-infrared
cd my-infrared
npm install
git init -b main && git add -A && git commit -m "Start infrared"
```

Push it to a new private repository on GitHub, so Workers Builds can deploy it later (step 9).

## 2. Describe what to watch

Edit `topology.yml`: your projects, what each one runs on, and the URLs to check. It starts as an
example to replace, or make one in the
[topology builder](https://infrared.harrisonjennings.au/builder/) and download it.
[The topology format](guides/topology.md) covers every field. Put each project's icon
in `icons/` and name it in the topology. You'll check the file once setup finishes, in step 5.

## 3. Prepare alert email

1. In Resend, add a dedicated subdomain for alerts, such as `notify.example.com`, so alert
   reputation and DNS records stay apart from your domain's other mail.
2. Add exactly the DNS records Resend lists, in the Cloudflare DNS dashboard, each set to **DNS
   only** (not proxied).
3. Wait for Resend to show the domain as verified.
4. Create an API key with **sending access only**, restricted to that domain. Keep it for step 6.

## 4. Run setup

```sh
npx wrangler login
npx infrared setup
```

Setup asks for:

| Question                  | Example                                |
| ------------------------- | -------------------------------------- |
| Worker name               | `infrared`                             |
| Dashboard domain          | `ops.example.com`                      |
| Status page domain        | `status.example.com`                   |
| Name the dashboard greets | `Sam` (optional)                       |
| Alert sender              | `infrared <alerts@notify.example.com>` |
| Access team domain        | `example` (your team name)             |

It then creates two D1 databases and two KV namespaces (one of each for production, one for
Previews), and lists the Access applications to add. Leave it waiting at "Audience tag" while you do
step 5.

## 5. Put the dashboard behind Access

In **Zero Trust → Access → Applications**, add two **self-hosted** applications:

1. **The dashboard.** Application domain: your dashboard domain, with no path. Add a policy with
   action **Allow** and a rule for your email address (and anyone else who should see the
   dashboard). Save, then open the application's **Overview** and copy its **Application Audience
   (AUD) Tag**.
2. **The webhooks.** Application domain: the same domain, with the path `hooks/*`. Add a policy with
   action **Bypass** and the selector **Everyone**. Access picks the most specific application for
   each request, so only `/hooks/` paths skip the sign-in: the webhooks, which check their own
   signatures, and the failure drill's target.

Paste the audience tag into setup. It writes `infrared.jsonc` and sets two secrets with safe
starting values: monitoring off, and no alert recipients.

Then run `npx infrared build`. It checks `topology.yml` and shows the projected daily usage; fix
anything it reports before going on. Commit `infrared.jsonc` with your topology: it holds IDs, not
secrets. Its fields are in the [infrared.jsonc reference](reference/infrared-jsonc.md).

The dashboard is protected before anything is deployed, so it's never public, even for a moment.

## 6. Set the alert secrets

With `<name>` the Worker name you gave setup:

```sh
npx wrangler secret put RESEND_API_KEY --name <name>
npx wrangler secret put ALERT_RECIPIENTS_JSON --name <name>
```

Paste the Resend key for the first. For the second, enter a JSON list of up to five addresses,
each optionally with a label the dashboard shows:

```json
[{ "email": "you@example.com", "label": "Personal inbox" }]
```

`[]` keeps alert email off.

## 7. Deploy

```sh
npx infrared deploy
npx infrared deploy --status
```

The first command applies the database migrations and deploys the dashboard, creating its custom
domain. The second deploys the public status page. Then:

1. Sign in at your dashboard domain. The System page should say monitoring is paused.
2. Run `npx infrared doctor`. Everything should pass, apart from a warning about Previews, which
   step 8 clears.

## 8. Protect Previews

In **Workers & Pages**, open your dashboard Worker's **Access** tab and protect **Previews only**,
with the same policy as the dashboard. (**Settings → Domains & Routes** has the same switch, beside
Preview URLs.) Copy that application's audience tag into `infrared.jsonc` as
`access.previewAud`, or run `npx infrared setup --preview-aud <tag>`, then deploy again. Until then,
Previews refuse every request.

## 9. Deploy from GitHub

Connect each Worker to your repository in **Workers & Pages → (the Worker) → Settings → Build**, so
merging to `main` deploys and every pull request gets a Preview:

| Setting                      | Dashboard Worker (`<name>`) | Status page Worker (`<name>-status`) |
| ---------------------------- | --------------------------- | ------------------------------------ |
| Production branch            | `main`                      | `main`                               |
| Build command                | `npx infrared build`        | `npx infrared build`                 |
| Deploy command               | `npx infrared deploy`       | `npx infrared deploy --status`       |
| Non-production branch builds | Enabled                     | Enabled                              |
| Preview command              | `npx infrared preview`      | `npx infrared preview --status`      |

Cloudflare fills in its own commands (`npm run build`, `npx wrangler deploy` and so on): replace
all three with the ones above. Plain Wrangler would skip the database migrations, and on the status
page Worker would deploy the wrong configuration.

Connecting may show **Set up Worker Previews**, which moves the Worker to the preview model infrared
uses. Select **Set up**, tick **I have configured my Preview settings** (they come from the
generated configuration, and Previews need no secrets), enter the Preview command from the table and
select **Switch to Worker Previews**.

Connecting doesn't start a build: the next push to `main` does. The first Preview fills the Preview
database with sample data built from your topology, so Previews show checks and history rather than
an empty dashboard.

## 10. Turn monitoring on

```sh
npx wrangler secret put MONITORING_ENABLED --name <name>   # enter: true
```

Within a few minutes the System page should show the scheduler as healthy and the first checks.
Send yourself a test alert with the failure drill (**System → Failure drill**). It opens an incident
and emails the recipients you set.

## Optional extras

Each is off until you set it up. The steps are in [connectors](connectors/README.md) and
[running infrared](guides/running.md).

- [Delivery events](connectors/alert-email.md#delivery-events-delivered-opened-bounced): see whether each alert
  was delivered and opened.
- [GitHub connector](connectors/github.md): commits, workflow runs and Previews from a
  read-only GitHub App.
- [Cloudflare connector](connectors/cloudflare.md): Worker deployments, from a read-only
  API token.
- [Reporters](guides/reporting.md): services that report their own runs.
- [Watchdog](guides/running.md#watchdog): an outside service that notices if infrared itself stops.

## Updating and removing it

Each release arrives as a pull request: see [updating](guides/updating.md). To take the
install down, see [removing it](guides/removing.md).
