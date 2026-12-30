#!/usr/bin/env bash
# Exercise the reviewed image with synthetic inputs only. No public DNS, ACME or Entra requests.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
if (( $# < 1 || $# > 2 )); then
  echo "Usage: bash smoke.sh candidate-image [distinct-restore-image]" >&2
  exit 2
fi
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
mode="cold restart"
restore_ref=$STUDIO_IMAGE
restore=$candidate
if (( $# == 2 )); then
  mode="two-image rollback"
  restore_ref=${2:?Pass a nonempty restore image reference}
  restore=$(docker image inspect "$restore_ref" --format '{{.Id}}')
  if [[ "$candidate" == "$restore" ]]; then
    echo 'Rollback requires a distinct locally available restore image.' >&2
    exit 1
  fi
fi
project="dvs-smoke-$(openssl rand -hex 6)"
base=(docker compose --project-name "$project" --env-file /dev/null -f compose.yaml)
stack=("${base[@]}" -f compose.smoke.yaml)
# Check isolation before any resource creation, including the cleanup trap.
"${base[@]}" config --quiet
"${stack[@]}" config --format json | python3 -B stage-check.py config "$project" "$STUDIO_SMOKE_PREFIX"
work=$(mktemp -d)
cleanup() {
  local status=$?
  if (( status )); then
    echo "Smoke check failed during $phase. Removing the isolated site." >&2
  fi
  # Do not print container logs or bring the site back after a failed check.
  if ! "${stack[@]}" down --volumes --remove-orphans >/dev/null; then
    echo "Removal failed for project $project. Verify shutdown before any retry." >&2
    status=1
  fi
  rm -rf -- "$work"
  exit "$status"
}
phase="candidate startup"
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
proxy=$("${stack[@]}" ps -q proxy)
for attempt in {1..30}; do
  if docker cp "$proxy:/data/caddy/pki/authorities/local/root.crt" "$work/ca.crt" 2>/dev/null; then
    break
  fi
  sleep 1
done
test -s "$work/ca.crt"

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

# Verify the configuration actually mounted by Docker. Only the synthetic
# fixtures and proxy TLS state may cross the replacement boundary.
check_runtime() {
  local web=$1 proxy=$2 expected=$3
  test -n "$web"
  test -n "$proxy"
  test "$(docker inspect "$web" --format '{{.Image}}')" = "$expected"
  test "$(docker inspect "$web" --format '{{.HostConfig.ReadonlyRootfs}}')" = true
  local fixture tls
  fixture=$(docker inspect "$web" --format \
    '{{range .Mounts}}{{if ne .Type "tmpfs"}}{{.Name}}:{{.Destination}}:{{.RW}}{{end}}{{end}}')
  test "$fixture" = "${project}_fixtures:/run/studio:false"
  tls=$(docker inspect "$proxy" --format \
    '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}:{{.RW}}{{end}}{{end}}')
  test "$tls" = "${project}_tls_data:true"
  docker inspect "$web" --format '{{range .Config.Env}}{{println .}}{{end}}' \
    | grep -i '^studio__enable' | LC_ALL=C sort >"$work/switches"
  printf 'Studio__Enable%s=false\n' Analytics Bookmarks SavedViews TraceLinks TraceReads \
    | cmp -s - "$work/switches"
}

check_site() {
  local web=$1 dir=$2 port file name asset
  local -a entry style worker
  # Shared with denial(), including the later candidate-only route checks.
  mkdir "$dir"
  port=$("${stack[@]}" port proxy 8443)
  [[ "$port" =~ ^127\.0\.0\.1:[0-9]+$ ]]
  request=(curl --silent --show-error --max-time 5 --noproxy studio.test
    --connect-to "studio.test:443:$port" --cacert "$work/ca.crt")
  "${request[@]}" --retry 10 --retry-delay 1 --retry-connrefused --fail \
    --output /dev/null --dump-header "$dir/health" https://studio.test/healthz
  grep -Eq '^HTTP/[^ ]+ 200([[:space:]]|$)' "$dir/health"
  grep -iq '^strict-transport-security: max-age=' "$dir/health"
  openssl s_client -connect "$port" -servername studio.test -verify_hostname studio.test \
    -verify_return_error -CAfile "$work/ca.crt" </dev/null 2>"$dir/tls-check" \
    | openssl x509 -outform DER >"$dir/leaf.der"
  test -s "$dir/leaf.der"

  # Verify the shell and every packaged client asset against the running image.
  # Follow only flat assets listed in this image. Never fetch a provided URL.
  docker cp "$web:/app/wwwroot" "$dir/wwwroot"
  "${request[@]}" --fail --dump-header "$dir/shell" --output "$dir/index" https://studio.test/
  cmp "$dir/index" "$dir/wwwroot/index.html"
  grep -iq "script-src 'self'" "$dir/shell"
  grep -iq "worker-src 'self'" "$dir/shell"
  for file in "$dir"/wwwroot/assets/*; do
    name=$(basename "$file")
    [[ "$name" =~ ^[a-zA-Z0-9_-][.a-zA-Z0-9_-]+$ ]]
    test -s "$file"
    "${request[@]}" --fail --output "$dir/client" "https://studio.test/assets/$name"
    cmp "$file" "$dir/client"
  done
  entry=("$dir"/wwwroot/assets/index-*.js)
  style=("$dir"/wwwroot/assets/index-*.css)
  worker=("$dir"/wwwroot/assets/analysis.worker-*.js)
  for asset in "${entry[@]}" "${style[@]}" "${worker[@]}"; do test -s "$asset"; done
  grep -Fq "/assets/${entry[0]##*/}" "$dir/index"
  grep -Fq "/assets/${style[0]##*/}" "$dir/index"
  grep -Fq "/assets/${worker[0]##*/}" "${entry[0]}"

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
  grep -q 'STUDIO_READ v1 search denied' "$work/operations"
  if grep -q 'synthetic-private-marker' "$work/operations"; then exit 1; fi
}

phase="candidate verification"
check_runtime "$web" "$proxy" "$candidate"
check_site "$web" "$work/candidate"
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

# Resolve the same local restore reference again before stopping the site.
# A moved tag, incompatible override or missing image invalidates the drill.
phase="restore preflight"
test "$(docker image inspect "$restore_ref" --format '{{.Id}}')" = "$restore"
export STUDIO_IMAGE="$restore_ref"
"${stack[@]}" config --format json | python3 -B stage-check.py config "$project" "$STUDIO_SMOKE_PREFIX"
phase="isolated shutdown"
"${stack[@]}" stop proxy web
running=$("${stack[@]}" ps --status running -q)
test -z "$running"

phase="$mode"
"${stack[@]}" up --detach --no-build --pull never --force-recreate
newweb=$("${stack[@]}" ps -q web)
newproxy=$("${stack[@]}" ps -q proxy)
test "$web" != "$newweb"
test "$proxy" != "$newproxy"
check_runtime "$newweb" "$newproxy" "$restore"
docker cp "$newproxy:/data/caddy/pki/authorities/local/root.crt" "$work/restored-ca.crt"
cmp -s "$work/ca.crt" "$work/restored-ca.crt"
check_site "$newweb" "$work/restored"
cmp -s "$work/candidate/leaf.der" "$work/restored/leaf.der"
echo "Passed T26 $mode to $restore. Both containers replaced. Verified HTTPS, assets, isolated fixtures and denied reads."
