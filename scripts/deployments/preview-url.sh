#!/usr/bin/env bash
# A branch's Preview URL for one of this repository's Workers (infrared-dev, infrared-dev-status or
# infrared-site), as Workers Builds names it: the branch
# lowercased with anything other than letters and digits replaced by hyphens, then the Worker's name,
# on the account's workers.dev subdomain. Prints nothing when the hostname label would be too long to
# predict.
#
#   bash scripts/deployments/preview-url.sh feat/functional-ui
#   → https://feat-functional-ui-infrared-dev.harrisonjennings-au.workers.dev/
#   bash scripts/deployments/preview-url.sh feat/functional-ui infrared-dev-status
#   → https://feat-functional-ui-infrared-dev-status.harrisonjennings-au.workers.dev/
set -euo pipefail

branch="${1:?usage: preview-url.sh <branch> [worker]}"
worker="${2:-infrared-dev}"
case "$worker" in
  infrared-dev | infrared-dev-status | infrared-site) ;;
  *)
    echo "preview-url.sh: unknown Worker $worker" >&2
    exit 2
    ;;
esac
slug=$(printf '%s' "$branch" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9]+/-/g; s/^-+//; s/-+$//')
host="$slug-$worker"
if [ "${#host}" -le 63 ]; then
  echo "https://$host.harrisonjennings-au.workers.dev/"
fi
