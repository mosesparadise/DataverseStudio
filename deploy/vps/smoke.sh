#!/usr/bin/env bash
# Exercise the reviewed image with synthetic inputs only. No public DNS, ACME or Entra requests.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
export STUDIO_IMAGE="${1:?Pass the locally built Studio image tag}"
export STUDIO_HOST=studio.test
# Use Compose defaults, ignoring feature settings inherited from the developer shell.
unset STUDIO_ENABLE_TRACE_READS STUDIO_ENABLE_SAVED_VIEWS STUDIO_ENABLE_TRACE_LINKS
unset STUDIO_ENABLE_BOOKMARKS STUDIO_ENABLE_ANALYTICS
export STUDIO_SMOKE_PREFIX="10.$((RANDOM % 254 + 1)).$((RANDOM % 254 + 1))"
export STUDIO_TENANT=11111111-1111-4111-8111-111111111111
export STUDIO_CLIENT=22222222-2222-4222-8222-222222222222
export STUDIO_CREDENTIAL_REF=pilot-certificate
export STUDIO_ORIGIN_A=https://salesuat.crm4.dynamics.com
export STUDIO_ORIGIN_B=https://serviceqa.crm.dynamics.com
export STUDIO_CONFIG_DIR=/unused-in-smoke
candidate=$(docker image inspect "$STUDIO_IMAGE" --format '{{.Id}}')
project="dvs-smoke-$(openssl rand -hex 6)"
base=(docker compose --project-name "$project" --env-file /dev/null -f compose.yaml)
stack=("${base[@]}" -f compose.smoke.yaml)
# Check isolation before any resource creation, including the cleanup trap.
"${base[@]}" config --quiet
"${stack[@]}" config --format json | python3 -B stage-check.py config "$project" "$STUDIO_SMOKE_PREFIX"
work=$(mktemp -d)
cleanup() {
  if [[ $? != 0 ]]; then "${stack[@]}" logs --tail=12 || true; fi
  "${stack[@]}" down --volumes --remove-orphans >/dev/null || true
  rm -rf -- "$work"
}
trap cleanup EXIT

# Check the production issuer syntax without creating the production bridge.
helper=$("${stack[@]}" config --images | grep '^caddy:')
docker run --rm --network none --read-only --env STUDIO_HOST \
  --mount "type=bind,src=$PWD/Caddyfile,dst=/etc/caddy/Caddyfile,readonly" \
  --mount "type=bind,src=$PWD/issuer.caddy,dst=/etc/caddy/issuer.caddy,readonly" \
  "$helper" caddy adapt --config /etc/caddy/Caddyfile >/dev/null
"${stack[@]}" create --pull never web >/dev/null

# Match production ownership and mount the test key read-only, even on rootless Docker.
mkdir "$work/certs"
cp ../../hosted/Studio.Catalog.Tests/catalog.fixture.json "$work/catalog.json"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=studio.test \
  -keyout "$work/key" -out "$work/public.crt" 2>"$work/openssl.log"
openssl pkcs12 -export -passout pass: -inkey "$work/key" -in "$work/public.crt" \
  -out "$work/certs/pilot-certificate.pfx"
tar -C "$work" -cf - certs catalog.json | docker run --rm -i --network none --read-only \
  --mount "type=volume,src=${project}_fixtures,dst=/seed" "$helper" sh -ec '
    tar -xf - -C /seed
    chown -R 0:1654 /seed
    chmod 0550 /seed /seed/certs
    chmod 0440 /seed/catalog.json /seed/certs/*.pfx
  '

# An independent allowlist mismatch must fail at startup, before a request.
# A timeout, missing dependency or generic startup error cannot count as a denial.
status=0
timeout 45 "${stack[@]}" run --rm --no-deps -T --pull never \
  -e Studio__AllowedOrigins__1=https://unlisted.crm.dynamics.com web \
  >"$work/mismatch" 2>&1 || status=$?
if [[ "$status" != 1 ]] || ! grep -Fq 'Unapproved or duplicate organization origin.' "$work/mismatch"; then
  echo "Candidate did not reject the mismatched allowlist as expected (exit $status)." >&2
  exit 1
fi

"${stack[@]}" up --detach --no-build --pull never
web=$("${stack[@]}" ps -q web)
test "$(docker inspect "$web" --format '{{.Image}}')" = "$candidate"
port=$("${stack[@]}" port proxy 8443)
[[ "$port" =~ ^127\.0\.0\.1:[0-9]+$ ]]
proxy=$("${stack[@]}" ps -q proxy)
for attempt in {1..30}; do
  if docker cp "$proxy:/data/caddy/pki/authorities/local/root.crt" "$work/ca.crt" 2>/dev/null; then
    break
  fi
  sleep 1
done
test -s "$work/ca.crt"

request=(curl --silent --show-error --max-time 5 --noproxy studio.test
  --connect-to "studio.test:443:$port" --cacert "$work/ca.crt")
"${request[@]}" --retry 10 --retry-delay 1 --retry-connrefused --fail \
  --output /dev/null --dump-header "$work/health" https://studio.test/healthz
grep -Eq '^HTTP/[^ ]+ 200' "$work/health"
grep -iq '^strict-transport-security: max-age=' "$work/health"
# Verify the shell and every packaged client asset against the running image.
# Follow only flat assets listed in this image. Never fetch a provided URL.
docker cp "$web:/app/wwwroot" "$work/wwwroot"
"${request[@]}" --fail --dump-header "$work/shell" --output "$work/index" https://studio.test/
cmp "$work/index" "$work/wwwroot/index.html"
grep -iq "script-src 'self'" "$work/shell"
grep -iq "worker-src 'self'" "$work/shell"
for file in "$work"/wwwroot/assets/*; do
  name=$(basename "$file")
  [[ "$name" =~ ^[a-zA-Z0-9_-][.a-zA-Z0-9_-]+$ ]]
  test -s "$file"
  "${request[@]}" --fail --output "$work/client" "https://studio.test/assets/$name"
  cmp "$file" "$work/client"
done
entry=("$work"/wwwroot/assets/index-*.js)
style=("$work"/wwwroot/assets/index-*.css)
worker=("$work"/wwwroot/assets/analysis.worker-*.js)
for asset in "${entry[@]}" "${style[@]}" "${worker[@]}"; do test -s "$asset"; done
grep -Fq "/assets/${entry[0]##*/}" "$work/index"
grep -Fq "/assets/${style[0]##*/}" "$work/index"
grep -Fq "/assets/${worker[0]##*/}" "${entry[0]}"

denial() {
  local path=$1 status=$2 fault=$3
  shift 3
  "${request[@]}" --dump-header "$work/headers" --output "$work/body" \
    "$@" "https://studio.test/api/v1/$path"
  grep -Eq "^HTTP/[^ ]+ $status([[:space:]]|$)" "$work/headers"
  grep -Eiq '^cache-control: .*no-store' "$work/headers"
  if grep -Eiq '^(x-csrf-token|x-studio-features|set-cookie|location):' "$work/headers"; then exit 1; fi
  python3 -B stage-check.py fault "$fault" <"$work/body"
}
denial session 401 authentication_required -H 'X-Forwarded-Proto: http' -H 'X-Forwarded-Host: untrusted.invalid'
denial session 403 invalid_origin -H 'Origin: https://untrusted.invalid'

# Exercise the real web console formatter without enabling trace access.
denial searches 401 authentication_required -X POST -H 'X-Request-ID: synthetic-private-marker'
grep -Eiq '^x-studio-trace-reads: disabled' "$work/headers"
for attempt in {1..20}; do
  docker logs "$web" >"$work/operations" 2>&1
  if grep -q 'STUDIO_READ v1 search denied' "$work/operations"; then break; fi
  sleep 0.2
done
if grep -q 'synthetic-private-marker' "$work/operations"; then exit 1; fi
python3 -B - "$work/operations" <<'PY'
import sys
from test_alerts import Recovery
with open(sys.argv[1], "rb") as lines:
    result, received = Recovery().run_receiver(lines, 1)
if result.returncode or received != [b"studio.read.denied\n"]:
    sys.exit("Expected an acknowledged denial signal.")
PY

# Keep the alert drill above deterministic by testing the other routes afterwards.
for route in connections disconnect views resolve investigations pages details; do
  denial "$route" 401 authentication_required -X POST
done
echo "Passed T25 isolated candidate $candidate, disabled switches, allowlist, HTTPS assets and anonymous denials."

# Stop the entire isolated site. Default to a cold restart of the same reviewed
# image. A second locally built, compatible image permits a binary rollback drill.
"${stack[@]}" stop proxy web
test -z "$("${stack[@]}" ps --status running -q)"
export STUDIO_IMAGE="${2:-$STUDIO_IMAGE}"
restore=$(docker image inspect "$STUDIO_IMAGE" --format '{{.Id}}')
"${stack[@]}" up --detach --no-build --pull never --force-recreate
newweb=$("${stack[@]}" ps -q web)
test "$web" != "$newweb"
test "$(docker inspect "$newweb" --format '{{.Image}}')" = "$restore"
port=$("${stack[@]}" port proxy 8443)
[[ "$port" =~ ^127\.0\.0\.1:[0-9]+$ ]]
after=(curl --silent --show-error --max-time 5 --noproxy studio.test
  --connect-to "studio.test:443:$port" --cacert "$work/ca.crt")
"${after[@]}" --retry 10 --retry-delay 1 --retry-connrefused --fail \
  --output /dev/null https://studio.test/healthz
"${after[@]}" --dump-header "$work/restored" --output /dev/null https://studio.test/api/v1/session
grep -Eq '^HTTP/[^ ]+ 401' "$work/restored"
grep -Eiq '^cache-control: .*no-store' "$work/restored"
echo 'Passed HTTPS health, HSTS, client, denied session and read, local alert, service stop and cold recovery.'
