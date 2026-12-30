#!/usr/bin/env bash
# Smoke-tests a production deploy through Cloudflare Access with a dedicated service token.
#
#   smoke-test.sh <version URL> <version ID>
#
# The version URL is the deployed version's own workers.dev address (see version-url.sh). CI tests
# that rather than the custom domain because Bot Fight Mode on the custom domain's zone challenges
# requests from CI runners, and can't be bypassed without weakening it.
#
# Needs CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET. Without them it skips, so the job passes
# until the token is set up. Checks that:
#   1. the app answers healthy through Access;
#   2. the version answering is exactly the one deployed;
#   3. without the token, it still redirects to the Access login, so Access hasn't been loosened.
# Prints nothing secret. Exits non-zero on the first failure.
set -euo pipefail

base="${1:?version URL required}"
version="${2:?version ID required}"

if [ -z "${CF_ACCESS_CLIENT_ID:-}" ] || [ -z "${CF_ACCESS_CLIENT_SECRET:-}" ]; then
  echo "::notice::Smoke test skipped: the Access service token isn't configured."
  exit 0
fi

authed() {
  curl --silent --show-error --max-time 20 \
    --header "CF-Access-Client-Id: ${CF_ACCESS_CLIENT_ID}" \
    --header "CF-Access-Client-Secret: ${CF_ACCESS_CLIENT_SECRET}" \
    "$@"
}

fail() {
  echo "::error::Smoke test: $1"
  exit 1
}

health=$(authed --write-out '\n%{http_code}' "${base}/api/health") || fail "/api/health didn't answer"
status="${health##*$'\n'}"
[ "$status" = 200 ] || fail "/api/health returned ${status}"
[ "$(printf '%s' "${health%$'\n'*}" | jq -r .status)" = ok ] || fail "/api/health isn't ok"
echo "Healthy through Access."

serving=$(authed "${base}/api/system" | jq -r '.version.id // empty') || serving=""
[ "$serving" = "$version" ] || fail "expected version ${version}, but ${serving:-nothing} answered"
echo "Serving version ${version}."

redirect=$(curl --silent --output /dev/null --max-time 20 --write-out '%{http_code} %{redirect_url}' \
  "${base}/api/summary")
case "$redirect" in
  302\ https://*.cloudflareaccess.com/*) echo "Still behind Access without the token." ;;
  *) fail "the API answered ${redirect%% *} without Access credentials" ;;
esac
