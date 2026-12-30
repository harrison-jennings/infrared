# Connectors

A connector reads one outside system and stores what it finds, for the map, incidents and the
System page. Every connector is read-only. Those that need a credential are off until it's set; the
rest read public data as soon as the topology names something for them.

| Connector                       | What it reads                                                         | Setup                                               |
| ------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------- |
| [GitHub](github.md)             | CI, builds, deploys and pull requests, through a read-only GitHub App | A GitHub App                                        |
| [Vercel](vercel.md)             | Vercel builds, deploys and previews, as Vercel reports them to GitHub | The GitHub App                                      |
| [Cloudflare](cloudflare.md)     | Workers' deployments, bindings and cron schedules                     | An account API token                                |
| [Domains](domains.md)           | The topology's domains: DNS and registration                          | None                                                |
| [Certificates](certificates.md) | Each monitored host's certificates, from Certificate Transparency     | None, or an optional API key                        |
| [Listings](listings.md)         | Live versions on the VS Code Marketplace and Open VSX                 | None                                                |
| Provider status                 | The public status pages of the platforms you run on                   | None ([how](../guides/topology.md#provider-status)) |

[Alert email](alert-email.md) sends rather than reads, through Resend: its page covers recipients
and delivery events. What each connector can access is in
[permissions](../reference/permissions.md).
