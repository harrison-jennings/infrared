#!/usr/bin/env bash
# Smoke-tests a production deploy of the website through Cloudflare Access with a dedicated service
# token, as smoke-test.sh does for infrared.
#
#   site-smoke-test.sh <version URL>
#
# The version URL is the deployed version's own workers.dev address (version-url.sh), so the version
# answering is the one deployed. Needs CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET; without them
# it skips. Checks that:
#   1. the home page and the install guide answer through Access;
#   2. a deep link into the demo gets the demo's page, with its own policy, noindex and no-transform
#      (so Cloudflare doesn't add the Web Analytics script to it);
#   3. without the token, it still redirects to the Access login, so Access hasn't been loosened.
# Prints nothing secret. Exits non-zero on the first failure.
set -euo pipefail

base="${1:?version URL required}"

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

for path in / /docs/install/; do
  status=$(authed --output /dev/null --write-out '%{http_code}' "${base}${path}") || fail "${path} didn't answer"
  [ "$status" = 200 ] || fail "${path} returned ${status}"
done
echo "The home page and the install guide answer through Access."

headers=$(authed --dump-header - --output /dev/null "${base}/demo/incidents/") || fail "the demo didn't answer"
printf '%s' "$headers" | head -1 | grep -q ' 200' || fail "a deep link into the demo didn't return 200"
printf '%s' "$headers" | grep -qi "^x-robots-tag: noindex" || fail "the demo isn't marked noindex"
printf '%s' "$headers" | grep -qi "^content-security-policy:.*wasm-unsafe-eval" || fail "the demo's policy is missing"
printf '%s' "$headers" | grep -qi "^cache-control:.*no-transform" || fail "the demo can be changed on the way out (no no-transform)"
echo "The demo answers deep links with its own headers."

redirect=$(curl --silent --output /dev/null --max-time 20 --write-out '%{http_code} %{redirect_url}' "${base}/")
case "$redirect" in
  302\ https://*.cloudflareaccess.com/*) echo "Still behind Access without the token." ;;
  *) fail "the site answered ${redirect%% *} without Access credentials" ;;
esac
