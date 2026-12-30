# infrared.jsonc reference

Every field of `infrared.jsonc`, generated from its schema, `config/infrared.schema.json`. The file
holds one install's own values: names, addresses, Access and resource IDs. `infrared setup` writes
it, and none of it is secret, so it's committed with the topology. [Install](../install.md) covers
where each value comes from.

<!-- Generated from config/infrared.schema.json by npm run docs:schemas -->

## Top level

| Field                   | Type                  | Description                                                                                                                                                                                                   |
| ----------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `$schema`               | string                | The schema's address, so editors check the file as you type.                                                                                                                                                  |
| `name` (required)       | string                | The dashboard Worker's name. The status page Worker is &lt;name&gt;-status and the Workflows &lt;name&gt;-monitor-cycle and so on, so two installs in one account don't clash.                                |
| `dashboard` (required)  | [object](#dashboard)  | The private dashboard.                                                                                                                                                                                        |
| `statusPage` (required) | [object](#statuspage) | The public status page.                                                                                                                                                                                       |
| `alerts` (required)     | [object](#alerts)     | Alert email, sent through Resend.                                                                                                                                                                             |
| `access` (required)     | [object](#access)     | The Cloudflare Access applications in front of the dashboard.                                                                                                                                                 |
| `production` (required) | [object](#production) | The production database and status namespace.                                                                                                                                                                 |
| `previews` (required)   | [object](#previews)   | Previews read their own database and status namespace, never production's.                                                                                                                                    |
| `updateCheck`           | boolean               | Whether the System page shows when a newer release of infrared is on npm. infrared looks it up once a day with a plain request to npm's public registry, sending nothing about the install. Defaults to true. |

## `dashboard`

The private dashboard.

| Field               | Type   | Description                                                                                                                                                    |
| ------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `domain` (required) | string | The dashboard's custom domain, behind Cloudflare Access, such as ops.example.com. Alert emails link to it. A host name in lower case, such as ops.example.com. |
| `displayName`       | string | The name the Control Room greets. Leave it out for a greeting without a name. Up to 40 characters.                                                             |

## `statusPage`

The public status page.

| Field               | Type   | Description                                                                                                                                           |
| ------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `domain` (required) | string | The public status page's custom domain, such as status.example.com. It must not be behind Access. A host name in lower case, such as ops.example.com. |

## `alerts`

Alert email, sent through Resend.

| Field             | Type   | Description                                                                                                       |
| ----------------- | ------ | ----------------------------------------------------------------------------------------------------------------- |
| `from` (required) | string | The sender, on a domain verified with Resend, such as "infrared &lt;alerts@example.com&gt;". 3 to 200 characters. |

## `access`

The Cloudflare Access applications in front of the dashboard.

| Field                   | Type   | Description                                                                                                                                                                                                                                                                 |
| ----------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `teamDomain` (required) | string | The Cloudflare Access team domain, such as https://example.cloudflareaccess.com.                                                                                                                                                                                            |
| `aud` (required)        | string | The audience tag of the Access application that protects the dashboard's domain. An Access application's audience tag: 64 hexadecimal characters.                                                                                                                           |
| `previewAud`            | string | The audience tag of the Worker-level Access application that protects Previews and version addresses on workers.dev. It exists once the Worker is deployed; until it's set, Previews refuse every request. An Access application's audience tag: 64 hexadecimal characters. |

## `production`

The production database and status namespace.

| Field                 | Type                          | Description                                                                                    |
| --------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------- |
| `database` (required) | [object](#productiondatabase) | The D1 database.                                                                               |
| `statusKv` (required) | string                        | The ID of the KV namespace that holds the status page's snapshot, which infrared setup writes. |

### `production.database`

The D1 database.

| Field             | Type   | Description                                        |
| ----------------- | ------ | -------------------------------------------------- |
| `name` (required) | string | The D1 database's name.                            |
| `id` (required)   | string | The D1 database's ID, which infrared setup writes. |

## `previews`

Previews read their own database and status namespace, never production's.

| Field                 | Type                        | Description                                                                                    |
| --------------------- | --------------------------- | ---------------------------------------------------------------------------------------------- |
| `database` (required) | [object](#previewsdatabase) | The D1 database.                                                                               |
| `statusKv` (required) | string                      | The ID of the KV namespace that holds the status page's snapshot, which infrared setup writes. |

### `previews.database`

The D1 database.

| Field             | Type   | Description                                        |
| ----------------- | ------ | -------------------------------------------------- |
| `name` (required) | string | The D1 database's name.                            |
| `id` (required)   | string | The D1 database's ID, which infrared setup writes. |

<!-- End of generated section -->
