#!/usr/bin/env bash
# Stage a portable, framework-dependent preview from a freshly built web client.
set -euo pipefail
if [[ $# != 1 || $1 != /* || -e $1 ]]; then
  echo "Usage: bash tools/preview/build.sh /absolute/path/to/new-preview-folder" >&2
  exit 2
fi
dest=$1
cd "$(dirname "$0")/../.."
(cd hosted/client && npm run build)
mkdir -p "$dest/app"
python3 -B specs/001-trace-explorer/phase-6/dashboard.py "$dest/rollout.html"
cp -R hosted/client/dist "$dest/client"
cp tools/preview/assets/preview.{css,js} "$dest/client/assets/"
cp tools/preview/extra.json LICENSE "$dest/"

# Keep build-only test runners, adapters and symbols out of the local package.
stage=$(mktemp -d "$dest/.publish.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
dotnet publish hosted/Studio.Web.Tests/Studio.Web.Tests.csproj \
  -c Release --no-restore -p:StudioPreview=true -p:UseAppHost=false -o "$stage"
cp -R "$stage"/{Fixtures,runtimes} "$dest/app/"
cp "$stage"/{catalog.fixture,reference,Studio.Web.Tests.deps,Studio.Web.Tests.runtimeconfig}.json "$dest/app/"
for lib in "$stage"/*.dll; do
  case "$(basename "$lib")" in
    testhost.*|Microsoft.TestPlatform.*|Microsoft.VisualStudio.*|xunit.runner.*|xunit.execution.*) continue ;;
  esac
  cp "$lib" "$dest/app/"
done
echo "Staged synthetic preview at $dest"
