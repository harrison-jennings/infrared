#!/usr/bin/env bash
# A Worker version's own workers.dev address, from the "Version ID" in Workers Builds' check summary:
# the version ID's first eight characters, then the Worker's name, on the account's workers.dev
# subdomain. Prints nothing when the summary has no version ID. The Worker is infrared-dev unless named.
#
#   bash scripts/deployments/version-url.sh "Version ID: b551dc9f-6f71-4b34-9e2a-2b893b464647"
#   → https://b551dc9f-infrared-dev.harrisonjennings-au.workers.dev b551dc9f-6f71-4b34-9e2a-2b893b464647
#   bash scripts/deployments/version-url.sh "Version ID: b551dc9f-…" infrared-site
#   → https://b551dc9f-infrared-site.harrisonjennings-au.workers.dev b551dc9f-…
set -euo pipefail

summary="${1:-}"
worker="${2:-infrared-dev}"
id=$(printf '%s' "$summary" | grep -oE 'Version ID: [0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}' | head -1 | cut -d' ' -f3 || true)
if [ -n "$id" ]; then
  echo "https://${id:0:8}-${worker}.harrisonjennings-au.workers.dev $id"
fi
