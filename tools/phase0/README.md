# Run the Phase 0 reference checks

From the repository root, use Linux, Node.js 24 with npm and Python 3.12. Close any local Studio server occupying 127.0.0.1 port 4317. No Entra registration or Dataverse permissions are required. The package installs require network access. Use a disposable Python environment outside the source tree.

```sh
python3 -m venv ../studio-test-env
. ../studio-test-env/bin/activate
python -m pip install -r tools/phase0/requirements.txt
python -m playwright install --with-deps chromium
python tools/phase0/verify.py
```

On a machine with a working Chromium installation, skip the browser download and use `--chromium /usr/bin/chromium`. By default the runner looks for Chromium, Google Chrome and then the Python Playwright browser. To compare the original distribution too, supply the *original* v4 application ZIP as an extra input.

```sh
python tools/phase0/verify.py --archive ../Dataverse-Studio-v4.zip --out artifacts/phase0-archive
```

The Phase 0 bundle contains the source files and their manifest. An ordinary checkout needs no separate ZIP. The archive option rejects other packages, including the Phase 0 bundle. The verifier hashes the archive and reads its members without extracting them.

## How to interpret the run

1. Compare all 33 [manifest inputs](../../specs/001-trace-explorer/phase-0/reference.json), including the license and shipped HTML. Compare the original engine too when it is available. Stage only those inputs in a temporary directory, omitting the generated HTML. Build it from the staged sources and compare all bytes.
2. Check the 25 client tests and seven browser tests in offline contexts. Install the server and Node Playwright harness separately from lockfiles with lifecycle scripts disabled. Run 15 simulated adapter tests and the browser walkthrough against the local listener. Expect exactly 66 simulated Dataverse reads.
3. Run 18 additional [reference tests](../../specs/001-trace-explorer/fixtures/README.md) against the hash-checked scripts in the checkout. Validate the draft [API examples](../../specs/001-trace-explorer/contracts/README.md) offline. Verify the requirements, work items, Gherkin links, and adverse tests of the checker and staging process. No real authentication occurs.
4. Inspect `artifacts/phase0/results.json` and the named text files or the directory specified by `--out`. Use a fresh output directory for each retained run. Failure stops the sequence, returns a nonzero status and preserves results through the failing step. Recheck a mismatch against the distribution before changing an expectation. Retain the failure and resolution with the candidate.

Only installation receives proxy settings. The browser and adapter tests use a fresh home directory and an allowlist of environment variables. No existing profile, local credentials, installed repository modules or development server is required. The real adapter is never started with a live profile. Isolation here protects the test inputs. It does not provide an operating system network sandbox.

## CI and failure handling

The [GitHub workflow](../../.github/workflows/phase-0.yml) uses read-only repository access. It runs on pushes, pull requests and manual dispatch. Test artifacts are retained for 14 days. The original ZIP check is an additional local step. Do not add live secrets to the workflow.

If a dependency cannot be downloaded, check the approved package registry and proxy. For a browser launch failure, confirm the Chromium executable and system libraries. For a port conflict, stop the other listener before replaying. A mismatched hash or regression blocks baseline acceptance until reviewed. Keep the candidate separate from the reference. Record later approved changes in a new baseline and preserve the original manifest.

The [G0 review](../../specs/001-trace-explorer/phase-0/README.md) distinguishes automated evidence from required human decisions.
