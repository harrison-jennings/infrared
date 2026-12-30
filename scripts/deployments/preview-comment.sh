#!/usr/bin/env bash
# The pull request comment linking a branch's three Previews: infrared, its status page and the
# website. Workers
# Builds comments only when the pull request already exists as its build starts, so a pull request
# opened with its branch's first push often gets no comment from Cloudflare; the "Preview links"
# workflow posts this one instead. The first line marks it, so it's posted once.
#
#   bash scripts/deployments/preview-comment.sh feat/functional-ui
set -euo pipefail

branch="${1:?usage: preview-comment.sh <branch>}"
dir=$(dirname "$0")

link() {
  local url text
  url=$(bash "$dir/preview-url.sh" "$branch" "$1")
  if [ -n "$url" ]; then
    text=${url#https://}
    printf '[%s](%s)' "${text%/}" "$url"
  else
    printf 'The branch name is too long to predict its address; open it from the Cloudflare dashboard.'
  fi
}

cat <<COMMENT
<!-- preview-links -->
**Previews** of this branch, built by Cloudflare Workers Builds on every push:

| Worker | Preview |
| --- | --- |
| infrared | $(link infrared-dev) |
| Status page | $(link infrared-dev-status) |
| Website | $(link infrared-site) |

infrared's and the website's Previews are behind Cloudflare Access; infrared's uses the Preview database. The status page's Preview reads sample data. Each one's build is also recorded as a deployment on this pull request: **Preview**, **Status page preview** and **Website preview**.
COMMENT
