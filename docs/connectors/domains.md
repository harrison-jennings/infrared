# Domains connector

Listed domains need no setup beyond the topology's `domains` block. The connector reads Cloudflare's public DNS over HTTPS resolver, IANA's RDAP
bootstrap file and the registries' RDAP servers, with no credentials, in the provider status
Workflow: DNS every 6 hours and registration daily. For a registry that publishes no expiry, such
as .au, keep `renews` up to date after each renewal. The Monitors page's Domains section shows each
domain's last reads and any problem, and the Domains tile on the System page's Sources tab says
whether reading works; a source that fails keeps its last answers and is tried again
after an hour.
