# Security policy

## Reporting a vulnerability

Please report security issues privately. **Do not open a public issue.**

- If GitHub private vulnerability reporting is enabled for this repository, use
  **Security → Report a vulnerability**.
- Otherwise, contact the maintainer through their GitHub profile and ask for a private channel
  before sharing details.

Include a description of the issue, the affected component and steps to reproduce. You will receive
an acknowledgement, and the fix will be coordinated with you before any public disclosure.

## Supported versions

Fixes go into the latest release only. While infrared is at 0.x, update to the newest version to
get them.

## Scope

In scope:

- the dashboard Worker, its API, webhooks and web app;
- the public status page Worker;
- the `infrared` command and `create-infrared`;
- the published `getinfrared` and `create-infrared` packages, and the workflow that releases them;
- the configuration and deployment guidance in this repository.

Out of scope:

- the monitored websites themselves;
- vulnerabilities in Cloudflare, GitHub, Resend or other platforms (report those to the provider);
- anything that needs access infrared trusts: an operator signed in through Access, or someone who
  can deploy the install or change its Cloudflare account.

## Security model

How an install is protected, who it trusts, what each credential can do, which services it talks
to and what's left to its owner are in [security](docs/reference/security.md).
