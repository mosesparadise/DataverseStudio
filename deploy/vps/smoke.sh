#!/usr/bin/env bash
# Exercise the reviewed image with synthetic inputs only. No public DNS, ACME or Entra requests.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
export STUDIO_IMAGE="${1:?Pass the locally built Studio image tag}"
export STUDIO_HOST=studio.test
export STUDIO_ENABLE_TRACE_READS=false
export STUDIO_TENANT=11111111-1111-4111-8111-111111111111
export STUDIO_CLIENT=22222222-2222-4222-8222-222222222222
export STUDIO_CREDENTIAL_REF=pilot-certificate
export STUDIO_ORIGIN_A=https://salesuat.crm4.dynamics.com
export STUDIO_ORIGIN_B=https://serviceqa.crm.dynamics.com
export STUDIO_CONFIG_DIR=/unused-in-smoke
docker image inspect "$STUDIO_IMAGE" >/dev/null
work=$(mktemp -d)
project="dvs-smoke-$(openssl rand -hex 6)"
base=(docker compose --project-name "$project" --env-file /dev/null -f compose.yaml)
stack=("${base[@]}" -f compose.smoke.yaml)
cleanup() {
  if [[ $? != 0 ]]; then "${stack[@]}" logs --tail=12 || true; fi
  "${stack[@]}" down --volumes --remove-orphans >/dev/null || true
  rm -rf -- "$work"
}
trap cleanup EXIT

# Confirm the production issuer and site syntax before substituting the test issuer.
"${base[@]}" config --quiet
"${base[@]}" run --rm --no-deps -T proxy caddy adapt --config /etc/caddy/Caddyfile >/dev/null
"${stack[@]}" config --quiet
"${stack[@]}" create web >/dev/null

# Match production ownership and mount the test key read-only, even on rootless Docker.
mkdir "$work/certs"
cp ../../hosted/Studio.Catalog.Tests/catalog.fixture.json "$work/catalog.json"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=studio.test \
  -keyout "$work/key" -out "$work/public.crt" 2>"$work/openssl.log"
openssl pkcs12 -export -passout pass: -inkey "$work/key" -in "$work/public.crt" \
  -out "$work/certs/pilot-certificate.pfx"
helper=$("${stack[@]}" config --images | grep '^caddy:')
tar -C "$work" -cf - certs catalog.json | docker run --rm -i --network none --read-only \
  --mount "type=volume,src=${project}_fixtures,dst=/seed" "$helper" sh -ec '
    tar -xf - -C /seed
    chown -R 0:1654 /seed
    chmod 0550 /seed /seed/certs
    chmod 0440 /seed/catalog.json /seed/certs/*.pfx
  '
"${stack[@]}" up --detach --no-build --pull never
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
"${request[@]}" --dump-header "$work/headers" --output "$work/body" \
  -H 'X-Forwarded-Proto: http' -H 'X-Forwarded-Host: untrusted.invalid' \
  https://studio.test/api/v1/session
grep -Eq '^HTTP/[^ ]+ 401' "$work/headers"
grep -Eiq '^cache-control: .*no-store' "$work/headers"
python3 - "$work/body" <<'PY'
import json, pathlib, sys
reply = json.loads(pathlib.Path(sys.argv[1]).read_text())
assert set(reply) == {"code", "diagnosticRef"} and reply["code"] == "authentication_required"
PY
"${request[@]}" --fail --dump-header "$work/shell" --output "$work/index" https://studio.test/
grep -iq "script-src 'self'" "$work/shell"
asset=$(grep -oE '/assets/[a-zA-Z0-9_-]+\.js' "$work/index" | head -1)
test -n "$asset"
"${request[@]}" --fail --output "$work/client" "https://studio.test$asset"
test -s "$work/client"

# Exercise the real web console formatter without enabling trace access.
"${request[@]}" --dump-header "$work/denied" --output /dev/null -X POST \
  -H 'X-Request-ID: synthetic-private-marker' https://studio.test/api/v1/searches
grep -Eq '^HTTP/[^ ]+ 401' "$work/denied"
grep -Eiq '^x-studio-trace-reads: disabled' "$work/denied"
web=$("${stack[@]}" ps -q web)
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
