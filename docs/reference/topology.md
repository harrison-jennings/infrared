# Topology reference

Every field of `topology.yml`, generated from its schema, `config/topology.schema.json`. Editors
that read the schema check the file as you type. The [topology guide](../guides/topology.md)
explains how projects, nodes and monitors fit together, with examples, and lists the checks the
compiler makes beyond the schema, such as unique IDs and edges between kinds that fit, under
[Validation](../guides/topology.md#validation).

<!-- Generated from config/topology.schema.json by npm run docs:schemas -->

## Top level

| Field                 | Type                           | Description                                                                                                                                                                                                                                                                                                           |
| --------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `version` (required)  | `1`                            | Topology format version.                                                                                                                                                                                                                                                                                              |
| `safety`              | [object](#safety)              | Lower limits than infrared's own, on enabled monitors and alert email.                                                                                                                                                                                                                                                |
| `alertEmail`          | [object](#alertemail)          | Optional settings for alert and notice emails.                                                                                                                                                                                                                                                                        |
| `statusPage`          | [object](#statuspage)          | Optional public status page. Only monitors with a public block appear on it; nothing is public by default.                                                                                                                                                                                                            |
| `providers`           | [map](#providers)              | Status pages infrared reads. Cloudflare, GitHub, Resend, Vercel, Netlify, Google Cloud and npm are built in and read when nodes depend on them; others that publish an Atlassian Statuspage feed can be added by URL. Up to 12 entries.                                                                               |
| `cloudflare`          | [object](#cloudflare)          | Settings of the Cloudflare account the Workers run on. Never a credential.                                                                                                                                                                                                                                            |
| `reporters`           | [list of objects](#reporters)  | What sends infrared signed reports at /hooks/events/{id}, such as a CI job or a scheduled job: their runs and versions, for the nodes whose source names them. Each one's key is the Worker secret REPORT_KEY_ and its ID in capitals with _ for -; while that isn't set, the reporter doesn't exist. Up to 20 items. |
| `privacy`             | `full` or `minimal`            | minimal keeps no commit messages or error lines from connectors or reports; full (the default) keeps them, length-capped, for 90 days. Default `full`.                                                                                                                                                                |
| `projects` (required) | [list of objects](#projects)   | What you run, each project a line on the map from its repository to the addresses people use. At least 1 item.                                                                                                                                                                                                        |
| `monitors` (required) | [list of objects](#monitors)   | Addresses checked every minute, each shown on one endpoint node in its project. At most 24 enabled.                                                                                                                                                                                                                   |
| `heartbeats`          | [list of objects](#heartbeats) | Scheduled jobs infrared expects to hear from, such as a nightly import, through a reporter's signed reports. A run that doesn't report passed within its grace is missed. They don't count towards the monitor limit. Up to 50 items.                                                                                 |
| `domains`             | [list of objects](#domains)    | Domains whose name servers, DNSSEC and registration infrared reads, from DNS over HTTPS and the registries' RDAP servers. Their hosts are the enabled monitors' hosts on them. Up to 20 items.                                                                                                                        |

## `safety`

Lower limits than infrared's own, on enabled monitors and alert email.

| Field                | Type    | Description                                                                                                                                                                                                                                   |
| -------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `maxEnabledMonitors` | integer | Lowers the enabled-monitor limit. The maximum, also the default, is the most monitors a cycle can check and still finish inside its minute if every check times out. 1 to 24.                                                                 |
| `dailyAlertEmailCap` | integer | Alert emails sent per UTC day, across all recipients, before later ones are held back. Defaults to 100, Resend's Free daily limit; raise it only on a paid Resend plan, and lower it if the Resend account sends other email too. 1 to 1,000. |

## `alertEmail`

Optional settings for alert and notice emails.

| Field      | Type   | Description                                                                                                               |
| ---------- | ------ | ------------------------------------------------------------------------------------------------------------------------- |
| `timeZone` | string | IANA time zone for the times in alert and notice emails, such as Australia/Melbourne. Default `UTC`. Up to 64 characters. |

## `statusPage`

Optional public status page. Only monitors with a public block appear on it; nothing is public by default.

| Field              | Type                                   | Description                                                                                                                                    |
| ------------------ | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `title` (required) | string                                 | Shown in the page's header, such as your site's name. Up to 80 characters.                                                                     |
| `link`             | string                                 | Optional HTTPS address the title links to. An HTTPS address, in normalised form. Up to 2,048 characters.                                       |
| `icon`             | string                                 | Optional icon beside the title. Path of a site icon in the install's icons folder, served by infrared itself, such as /icons/example-site.svg. |
| `timeZone`         | string                                 | IANA time zone for times when the visitor's browser can't show its own, such as Australia/Sydney. Default `UTC`. Up to 64 characters.          |
| `profiles`         | [list of objects](#statuspageprofiles) | Profile links shown as platform logos in the header. Default `[]`. Up to 4 items.                                                              |

### `statusPage.profiles[]`

Profile links shown as platform logos in the header.

| Field                 | Type                   | Description                                                                                |
| --------------------- | ---------------------- | ------------------------------------------------------------------------------------------ |
| `platform` (required) | `github` or `linkedin` | The profile's platform, shown as its logo.                                                 |
| `url` (required)      | string                 | The profile's HTTPS address. An HTTPS address, in normalised form. Up to 2,048 characters. |

## `providers`

Status pages infrared reads. Cloudflare, GitHub, Resend, Vercel, Netlify, Google Cloud and npm are built in and read when nodes depend on them; others that publish an Atlassian Statuspage feed can be added by URL.

| Field        | Type                           | Description                                                                                                                                      |
| ------------ | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `cloudflare` | [object](#providerscloudflare) | Settings for Cloudflare's built-in status.                                                                                                       |
| `vercel`     | [object](#providersvercel)     | Settings for Vercel's built-in status.                                                                                                           |
| `<name>`     | [object](#providersname)       | Any other key, an ID of your choosing. A provider that publishes an Atlassian Statuspage feed, read from &lt;statuspage&gt;/api/v2/summary.json. |

### `providers.cloudflare`

Settings for Cloudflare's built-in status.

| Field       | Type            | Description                                                                                                            |
| ----------- | --------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `locations` | list of strings | Cloudflare data centres to show in node details, by their three-letter codes, such as SYD. Up to 20 items, no repeats. |

### `providers.vercel`

Settings for Vercel's built-in status.

| Field       | Type            | Description                                                                                            |
| ----------- | --------------- | ------------------------------------------------------------------------------------------------------ |
| `locations` | list of strings | Vercel data centres to show in node details, by their codes, such as SYD1. Up to 20 items, no repeats. |

### `providers.<name>`

A provider that publishes an Atlassian Statuspage feed, read from &lt;statuspage&gt;/api/v2/summary.json.

| Field                   | Type            | Description                                                                                                                                           |
| ----------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name` (required)       | string          | The provider's name, as shown beside its status. Up to 60 characters.                                                                                 |
| `statuspage` (required) | string          | The status page's address: https and a host name only, such as https://www.vercel-status.com. Up to 200 characters.                                   |
| `groups`                | list of strings | Statuspage groups whose components are the provider's services. Absent: every component counts. 1 to 20 items, no repeats, each up to 120 characters. |

## `cloudflare`

Settings of the Cloudflare account the Workers run on. Never a credential.

| Field        | Type   | Description                                                                                                                                                   |
| ------------ | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workersDev` | string | The account's workers.dev subdomain, such as example for example.workers.dev. Gives a pull request's preview address when the repository records none.        |
| `accountId`  | string | The Cloudflare account's ID, which the Cloudflare connector reads the topology's Workers from. An identifier, not a credential: the token is a Worker secret. |

## `reporters[]`

What sends infrared signed reports at /hooks/events/{id}, such as a CI job or a scheduled job: their runs and versions, for the nodes whose source names them. Each one's key is the Worker secret REPORT_KEY_ and its ID in capitals with _ for -; while that isn't set, the reporter doesn't exist.

| Field              | Type    | Description                                                                                                                  |
| ------------------ | ------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `id` (required)    | string  | Unique among reporters. Its key is the Worker secret REPORT_KEY_ and this ID in capitals, with _ for -. Up to 32 characters. |
| `label` (required) | string  | The reporter's name in the dashboard, such as Nightly import. Up to 80 characters.                                           |
| `dailyCap`         | integer | Reports accepted per UTC day before later ones are refused. Defaults to 1,000. 1 to 10,000.                                  |

## `projects[]`

What you run, each project a line on the map from its repository to the addresses people use.

| Field                   | Type                              | Description                                                                                                                                                                                   |
| ----------------------- | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id` (required)         | string                            | Unique among projects. Lower-case letters, digits and single hyphens, such as example-site. Up to 48 characters.                                                                              |
| `label` (required)      | string                            | The project's name on the map, such as Example site. Up to 80 characters.                                                                                                                     |
| `repository` (required) | string                            | GitHub repository in owner/name form. Up to 140 characters.                                                                                                                                   |
| `icon`                  | string                            | Optional path of the project's site icon, a file in the install's icons folder served by infrared itself, such as /icons/example-site.svg. Shown on the project's endpoints in the dashboard. |
| `nodes` (required)      | [list of objects](#projectsnodes) | The project's nodes: its repository, deliveries, runtimes, endpoints and listings. At least 1 item.                                                                                           |
| `edges` (required)      | [list of objects](#projectsedges) | How the project's nodes connect.                                                                                                                                                              |

### `projects[].nodes[]`

The project's nodes: its repository, deliveries, runtimes, endpoints and listings.

`kind` picks its form: `repository`, `delivery`, `runtime`, `endpoint` or `listing`.

### `projects[].nodes[]` with `kind: repository`

| Field              | Type                                       | Description                                                                                                                                                                                                        |
| ------------------ | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id` (required)    | string                                     | Unique across the whole topology, not only within its project. Lower-case letters, digits and single hyphens, such as example-site. Up to 48 characters.                                                           |
| `label` (required) | string                                     | Its name on the map: what it does, not the product, such as Deploy main. Up to 80 characters.                                                                                                                      |
| `tool`             | [object](#projectsnodestool)               | Where it's hosted, when that isn't GitHub. What a node runs on when infrared has no name for it, such as GitLab CI or Fly.io: the name the map shows, and the mark beside it (server, a plain one, when left out). |
| `source`           | [object](#projectsnodessource)             | What reads its runs: infrared's GitHub App, or a reporter's signed reports. Left out, nothing does.                                                                                                                |
| `providers`        | [list of objects](#projectsnodesproviders) | The provider components this node depends on, replacing its platform's defaults. An empty list shows no provider status. Up to 4 items.                                                                            |

### `projects[].nodes[]` with `kind: delivery`

| Field                 | Type                                                                           | Description                                                                                                                                                                                                     |
| --------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id` (required)       | string                                                                         | Unique across the whole topology, not only within its project. Lower-case letters, digits and single hyphens, such as example-site. Up to 48 characters.                                                        |
| `label` (required)    | string                                                                         | Its name on the map: what it does, not the product, such as Deploy main. Up to 80 characters.                                                                                                                   |
| `pipeline` (required) | `workers-builds`, `github-actions`, `dataform`, `vercel`, `netlify` or `other` | other for a pipeline infrared has no name for, named by tool.                                                                                                                                                   |
| `tool`                | [object](#projectsnodestool)                                                   | What it runs on when pipeline is other. What a node runs on when infrared has no name for it, such as GitLab CI or Fly.io: the name the map shows, and the mark beside it (server, a plain one, when left out). |
| `source`              | [object](#projectsnodessource)                                                 | What reads its deploys: infrared's GitHub App, or a reporter's signed reports. Left out, nothing does.                                                                                                          |
| `providers`           | [list of objects](#projectsnodesproviders)                                     | The provider components this node depends on, replacing its platform's defaults. An empty list shows no provider status. Up to 4 items.                                                                         |
| `schedules`           | [list of objects](#projectsnodesschedules)                                     | Scheduled jobs it runs, shown beneath it. Nothing checks that they ran: use a heartbeat for that. Up to 6 items.                                                                                                |

### `projects[].nodes[]` with `kind: runtime`

| Field                 | Type                                                                                 | Description                                                                                                                                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id` (required)       | string                                                                               | Unique across the whole topology, not only within its project. Lower-case letters, digits and single hyphens, such as example-site. Up to 48 characters.                                                        |
| `label` (required)    | string                                                                               | Its name on the map: what it does, not the product, such as Deploy main. Up to 80 characters.                                                                                                                   |
| `platform` (required) | `cloudflare-workers`, `google-cloud-run`, `bigquery`, `vercel`, `netlify` or `other` | other for a platform infrared has no name for, named by tool.                                                                                                                                                   |
| `tool`                | [object](#projectsnodestool)                                                         | What it runs on when platform is other. What a node runs on when infrared has no name for it, such as GitLab CI or Fly.io: the name the map shows, and the mark beside it (server, a plain one, when left out). |
| `source`              | [object](#projectsnodessource-on-a-runtime)                                          | What reads its versions: infrared's Cloudflare connector, or a reporter's signed reports. Left out, nothing does.                                                                                               |
| `providers`           | [list of objects](#projectsnodesproviders)                                           | The provider components this node depends on, replacing its platform's defaults. An empty list shows no provider status. Up to 4 items.                                                                         |

### `projects[].nodes[]` with `kind: endpoint`

| Field              | Type   | Description                                                                                                                                              |
| ------------------ | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id` (required)    | string | Unique across the whole topology, not only within its project. Lower-case letters, digits and single hyphens, such as example-site. Up to 48 characters. |
| `label` (required) | string | Its name on the map: what it does, not the product, such as Deploy main. Up to 80 characters.                                                            |
| `monitor`          | string | ID of the monitor whose runtime state this endpoint displays. Lower-case letters, digits and single hyphens, such as example-site. Up to 48 characters.  |

### `projects[].nodes[]` with `kind: listing`

| Field                    | Type                                      | Description                                                                                                                                                                              |
| ------------------------ | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id` (required)          | string                                    | Unique across the whole topology, not only within its project. Lower-case letters, digits and single hyphens, such as example-site. Up to 48 characters.                                 |
| `label` (required)       | string                                    | Its name on the map: what it does, not the product, such as Deploy main. Up to 80 characters.                                                                                            |
| `marketplace` (required) | `vscode-marketplace`, `open-vsx` or `npm` | Where it's published: a VS Code extension marketplace, or the npm registry.                                                                                                              |
| `extension`              | string                                    | On the VS Code Marketplace and Open VSX, and required there: the extension's identifier, publisher (or namespace) and name, as in acme.notes.                                            |
| `package`                | string                                    | On npm, and required there: the package's name, with its scope if it has one, as in acme-cli or @acme/cli. Up to 214 characters.                                                         |
| `step`                   | string                                    | What publishes it in its delivery's run, by name: the job when the run has several, otherwise the step. When it fails, the listing says it's behind straight away. Up to 200 characters. |

### `projects[].nodes[].tool`

What a node runs on when infrared has no name for it, such as GitLab CI or Fly.io: the name the map shows, and the mark beside it (server, a plain one, when left out).

| Field             | Type                                                                                                                                                         | Description                                                     |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| `name` (required) | string                                                                                                                                                       | The name the map shows, such as GitLab CI. Up to 40 characters. |
| `mark`            | `bitbucket`, `buildkite`, `circleci`, `digitalocean`, `docker`, `fly`, `gitlab`, `hetzner`, `netlify`, `railway`, `render`, `server`, `supabase` or `vercel` | The logo beside it. server, a plain one, when left out.         |

### `projects[].nodes[].source`

What reads its runs: infrared's GitHub App, or a reporter's signed reports. Left out, nothing does.

`connector` picks its form: `github` or `report`.

### `projects[].nodes[].source` with `connector: github`

Read this node from GitHub through infrared's GitHub App. A repository node reads its project's repository, and may name workflow files to treat as post-deploy checks or to ignore; a Workers Builds delivery names its Worker, a GitHub Actions delivery names its workflow file, and a Vercel delivery names its Vercel project when the repository has more than one.

| Field      | Type            | Description                                                                                                                                                                                                                                                                    |
| ---------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `worker`   | string          | For a Workers Builds delivery: the Worker's name, as in its check runs (Workers Builds: name).                                                                                                                                                                                 |
| `workflow` | string          | For a GitHub Actions delivery: the workflow file in .github/workflows, such as deploy.yml.                                                                                                                                                                                     |
| `project`  | string          | For a Vercel delivery: its Vercel project's name, as in the project's address on vercel.com. Needed only when more than one Vercel project builds from the repository.                                                                                                         |
| `checks`   | list of strings | For a repository: workflow files that are always post-deploy checks, whatever starts them. Without this, a workflow started by another run, a check or a deployment is one. A failing check on the default branch shows the repository as failing. Up to 20 items, no repeats. |
| `ignore`   | list of strings | For a repository: workflow files never counted on its node, as CI or as checks, such as a bot's or a link checker's. Up to 20 items, no repeats.                                                                                                                               |
| `rebuilds` | boolean         | For a delivery that also rebuilds without a new commit, such as through a Workers Builds deploy hook: a deployment of its runtime with no GitHub record then counts as its rebuild of the newest commit on its branch, rather than an unknown deployment.                      |

### `projects[].nodes[].source` with `connector: report`

Written by a reporter's signed reports rather than read by a connector: a repository's or delivery's runs, or a runtime's versions.

| Field                 | Type   | Description                                             |
| --------------------- | ------ | ------------------------------------------------------- |
| `reporter` (required) | string | The ID of a reporter in reporters. Up to 32 characters. |

### `projects[].nodes[].providers[]`

The provider components this node depends on, replacing its platform's defaults. An empty list shows no provider status.

| Field                   | Type            | Description                                                                                                                                                                   |
| ----------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `provider` (required)   | string          | A built-in provider (cloudflare, github, resend, vercel, netlify, google-cloud, npm) or one declared under providers.                                                         |
| `components` (required) | list of strings | Component names exactly as the provider's status page spells them. For Google Cloud, product names such as "Cloud Run". 1 to 20 items, no repeats, each up to 120 characters. |
| `regions`               | list of strings | Google Cloud only: the regions whose incidents apply, such as australia-southeast2. Global incidents always apply. 1 to 10 items, no repeats.                                 |

### `projects[].nodes[].schedules[]`

Scheduled jobs it runs, shown beneath it. Nothing checks that they ran: use a heartbeat for that.

| Field             | Type   | Description                                                                             |
| ----------------- | ------ | --------------------------------------------------------------------------------------- |
| `name` (required) | string | What the job does, such as Rebuild the sitemap. Up to 80 characters.                    |
| `cron` (required) | string | Five fields: minute, hour, day of month, month, day of week. Up to 100 characters.      |
| `timezone`        | string | An IANA time zone, such as Australia/Melbourne. UTC when left out. Up to 64 characters. |

### `projects[].nodes[].source` on a runtime

What reads its versions: infrared's Cloudflare connector, or a reporter's signed reports. Left out, nothing does.

`connector` picks its form: `cloudflare` or `report`.

### `projects[].nodes[].source` on a runtime with `connector: cloudflare`

Read this Cloudflare Workers runtime through infrared's Cloudflare connector: its deployments, bindings and cron triggers. Names the Worker; the account comes from cloudflare.accountId.

| Field               | Type   | Description                                       |
| ------------------- | ------ | ------------------------------------------------- |
| `worker` (required) | string | The Worker's script name, as Cloudflare names it. |

### `projects[].nodes[].source` on a runtime with `connector: report`

Written by a reporter's signed reports rather than read by a connector: a repository's or delivery's runs, or a runtime's versions.

| Field                 | Type   | Description                                             |
| --------------------- | ------ | ------------------------------------------------------- |
| `reporter` (required) | string | The ID of a reporter in reporters. Up to 32 characters. |

### `projects[].edges[]`

How the project's nodes connect.

| Field                     | Type                                                                             | Description                                                                                                                                                                                                                               |
| ------------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `from` (required)         | string                                                                           | The ID of the node it starts from. Lower-case letters, digits and single hyphens, such as example-site. Up to 48 characters.                                                                                                              |
| `to` (required)           | string                                                                           | The ID of the node it goes to. Lower-case letters, digits and single hyphens, such as example-site. Up to 48 characters.                                                                                                                  |
| `relationship` (required) | `deploys-through`, `deploys`, `serves`, `proxies-to`, `publishes` or `writes-to` | deploys-through: repository to delivery. deploys: delivery to runtime. serves: runtime to endpoint. proxies-to: runtime to runtime. publishes: delivery to listing. writes-to: delivery or runtime to runtime, for data rather than code. |

## `monitors[]`

Addresses checked every minute, each shown on one endpoint node in its project. At most 24 enabled.

| Field                | Type                              | Description                                                                                                                                    |
| -------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `id` (required)      | string                            | Unique among monitors and heartbeats. Lower-case letters, digits and single hyphens, such as example-site. Up to 48 characters.                |
| `label` (required)   | string                            | Its name in the dashboard and alert email. Up to 80 characters.                                                                                |
| `project` (required) | string                            | The ID of its project, whose endpoint node shows it. Lower-case letters, digits and single hyphens, such as example-site. Up to 48 characters. |
| `url` (required)     | string                            | HTTPS URL without credentials, query string or fragment. Up to 2,048 characters.                                                               |
| `public`             | [object](#monitorspublic)         | Puts the monitor on the public status page under this name. The monitored URL is never shown; set link for the name to link somewhere.         |
| `enabled`            | boolean                           | false keeps the monitor in the topology without checking it. Default `true`.                                                                   |
| `method`             | `GET`                             | The request's method. Only GET. Default `GET`.                                                                                                 |
| `intervalSeconds`    | `60`                              | Check interval. Only one-minute checks are supported. Default `60`.                                                                            |
| `timeoutMs`          | integer                           | How long a check waits for the response, in milliseconds. Default `10000`. 1,000 to 10,000.                                                    |
| `assertion`          | [object](#monitorsassertion)      | What counts as a pass. Any 2xx status when left out. Default `{ type: status }`.                                                               |
| `incidentPolicy`     | [object](#monitorsincidentpolicy) | Failed checks in a row that open an incident, and passes in a row that recover it. Default `{ failuresToOpen: 2, successesToRecover: 2 }`.     |

### `monitors[].public`

Puts the monitor on the public status page under this name. The monitored URL is never shown; set link for the name to link somewhere.

| Field             | Type   | Description                                                                                                                           |
| ----------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `name` (required) | string | The public name, such as Website. Up to 80 characters.                                                                                |
| `group`           | string | Optional group heading; monitors without one stand alone. Up to 80 characters.                                                        |
| `link`            | string | Optional HTTPS address the name links to, usually the site's home page. An HTTPS address, in normalised form. Up to 2,048 characters. |

### `monitors[].assertion`

What counts as a pass. Any 2xx status when left out.

`type` picks its form: `status`, `html` or `exact`.

### `monitors[].assertion` with `type: status`

Any 2xx status. The body isn't read. Used when a monitor sets no assertion.

### `monitors[].assertion` with `type: html`

Any 2xx status, and the first element matching selector within maxBytes has an attribute (or, without attribute, text) that equals or ends with the expected value. Set exactly one of equals or endsWith.

| Field                 | Type    | Description                                                                                  |
| --------------------- | ------- | -------------------------------------------------------------------------------------------- |
| `selector` (required) | string  | CSS selector supported by the Workers HTMLRewriter. Up to 200 characters.                    |
| `attribute`           | string  | Attribute to compare. Omit to compare the element's text. Up to 64 characters.               |
| `equals`              | string  | The value it must equal. Up to 256 characters.                                               |
| `endsWith`            | string  | The value it must end with. Up to 256 characters.                                            |
| `maxBytes` (required) | integer | Maximum number of response bytes inspected. The rest of the body is never read. 1 to 65,536. |

### `monitors[].assertion` with `type: exact`

Exactly expectedStatus, and the whole body equals value.

| Field                       | Type    | Description                                                                                  |
| --------------------------- | ------- | -------------------------------------------------------------------------------------------- |
| `value` (required)          | string  | The whole body, exactly. Up to 256 characters.                                               |
| `expectedStatus` (required) | integer | The status code the response must have. 100 to 599.                                          |
| `maxBytes` (required)       | integer | Maximum number of response bytes inspected. The rest of the body is never read. 1 to 65,536. |

### `monitors[].incidentPolicy`

Failed checks in a row that open an incident, and passes in a row that recover it.

| Field                           | Type    | Description                                            |
| ------------------------------- | ------- | ------------------------------------------------------ |
| `failuresToOpen` (required)     | integer | Failed checks in a row that open an incident. 1 to 10. |
| `successesToRecover` (required) | integer | Passing checks in a row that recover it. 1 to 10.      |

## `heartbeats[]`

Scheduled jobs infrared expects to hear from, such as a nightly import, through a reporter's signed reports. A run that doesn't report passed within its grace is missed. They don't count towards the monitor limit.

| Field                 | Type                                | Description                                                                                                                                                                                                        |
| --------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id` (required)       | string                              | Unique among heartbeats and monitors. Lower-case letters, digits and single hyphens, such as example-site. Up to 48 characters.                                                                                    |
| `label` (required)    | string                              | Its name in the dashboard and alert email, such as Nightly import. Up to 80 characters.                                                                                                                            |
| `project` (required)  | string                              | The ID of its project. Lower-case letters, digits and single hyphens, such as example-site. Up to 48 characters.                                                                                                   |
| `on` (required)       | string                              | The node it hangs beneath: a repository, delivery or runtime in its project. Lower-case letters, digits and single hyphens, such as example-site. Up to 48 characters.                                             |
| `reporter` (required) | string                              | The ID of the reporter in reporters whose signed reports are its runs. Up to 32 characters.                                                                                                                        |
| `cron`                | string                              | When it's due: five fields (minute, hour, day of month, month, day of week), from every 5 minutes to every 7 days. Use cron or every, not both. Up to 100 characters.                                              |
| `timezone`            | string                              | An IANA time zone for cron, such as Australia/Melbourne. UTC when left out. Up to 64 characters.                                                                                                                   |
| `every`               | string                              | When it's due: this long after its last pass, such as 30m, 6h or 1d; from 5 minutes to 7 days. Use cron or every, not both.                                                                                        |
| `grace`               | string                              | How long after it's due a run may take to report passed and still be on time, such as 15m or 2h. Defaults to 15 minutes, or half the shortest gap between runs when that's shorter. Must be shorter than that gap. |
| `incidentPolicy`      | [object](#heartbeatsincidentpolicy) | Missed or failed runs in a row that open an incident, and passes in a row that recover it. Default `{ failuresToOpen: 1, successesToRecover: 1 }`.                                                                 |

### `heartbeats[].incidentPolicy`

Missed or failed runs in a row that open an incident, and passes in a row that recover it.

| Field                           | Type    | Description                                                    |
| ------------------------------- | ------- | -------------------------------------------------------------- |
| `failuresToOpen` (required)     | integer | Missed or failed runs in a row that open an incident. 1 to 10. |
| `successesToRecover` (required) | integer | Passes in a row that recover it. 1 to 10.                      |

## `domains[]`

Domains whose name servers, DNSSEC and registration infrared reads, from DNS over HTTPS and the registries' RDAP servers. Their hosts are the enabled monitors' hosts on them.

| Field             | Type   | Description                                                                                                                   |
| ----------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `name` (required) | string | The registered name, such as example.com or example.com.au, in lower case. Up to 253 characters.                              |
| `renews`          | string | When it renews, as YYYY-MM-DD, for a registry that publishes no expiry date, such as .au. A date the registry publishes wins. |

<!-- End of generated section -->
