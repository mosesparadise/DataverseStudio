# Windows desktop builds

[Desktop Windows artifacts](../../.github/workflows/desktop.yml) builds WPF, Electron and Avalonia from one checkout. All three Windows x64 applications are unsigned evaluation builds. No GitHub release, VPS or Dataverse environment is changed. The hosted service keeps its separate qualification and release gates.

## Download a build

1. Open **Actions → Desktop Windows artifacts** in GitHub. Choose a successful push run for `main` or `desktop/**`, or choose **Run workflow** once this workflow is on the default branch.
2. Confirm the commit. The summary links to each complete ZIP and to `SHA256SUMS-<run ID>-<attempt>.txt`. Re-runs use a new suffix. Downloads are available for 14 days, subject to repository policy. GitHub requires sign-in. Anyone with read access can download these artifacts, including readers of a public repository.
3. In PowerShell, run `Get-FileHash -Algorithm SHA256 .\DataverseStudio-*-win-x64-*.zip` and compare each hash with its entry in the checksums file from the same attempt.
4. Extract each ZIP to a separate folder and follow [the sample investigation](../START-HERE.md#compare-editions-in-five-minutes). WPF and Avalonia need the WebView2 Evergreen Runtime. Electron includes Chromium.

Pull requests build, test, scan and verify the ZIPs without uploading desktop builds. The job uses a read-only repository token. It never uses a release token or publishes to a GitHub draft.

## Enable the environment picker

The optional Actions **repository variable** `STUDIO_DESKTOP_CLIENT_ID` holds the public application ID from [publisher setup](../PUBLISHER-SETUP.md). Its value is distributed inside all three packages. Never put a secret, token, connection string or tenant credentials there. A malformed nonempty ID fails the build. Pull requests omit the variable.

Without a configured ID, the packages support offline samples, advanced sign-in and connection strings with explicit IDs. The publisher can add the public ID after extraction. CI uses synthetic responses and never authenticates to a live tenant.

## What blocks publication

- The Linux job runs the locked npm and NuGet audits, client and Electron unit tests, .NET identity, engine and host tests, the native WebKitGTK filter checks and packaging tests. High and critical dependency findings block the run. The .NET projects treat restore warnings as errors.
- The Windows job builds the three editions sequentially because they share the Vite output directory. It checks the engine in each app, then uses the Electron development shell with a copy of the packaged engine for the synthetic environment picker and Trace Explorer walkthrough. WPF and Avalonia still need native visual checks before distribution.
- A checksum-pinned Trivy executable scans the unpacked application directories for known vulnerabilities and secrets. High or critical findings, scanner errors and unavailable databases fail the job. This is dependency and secret scanning. It does not certify the binaries as malware-free or sign them.
- Packaging rejects missing executables, wrong CPU targets, mismatched engine or client files, unexpected key files, links and changes since staging. It verifies every ZIP entry against the pre-scan hashes. All validation finishes before the first download is published.

## Reproduce the packaging steps locally

Use Python 3.12+, Node 24, the .NET 10 SDK and Trivy 0.77.0. Run from the repository root with an unused output directory. Use Windows for the engine and UI checks. Linux can cross-build and inspect the Windows archives, but cannot run the Windows executables.

```sh
npm ci --ignore-scripts --prefix hosted/client
npm ci --ignore-scripts --prefix desktop/electron
python -B -m unittest discover -s desktop/ci
python desktop/ci/windows.py build ../studio-windows
trivy fs --scanners vuln,secret --severity HIGH,CRITICAL --exit-code 1 --db-repository ghcr.io/aquasecurity/trivy-db:2 ../studio-windows/apps
python desktop/ci/windows.py package ../studio-windows
```

Run the archive command only after a successful scan. Local output goes to `../studio-windows/dist`. The workflow lists the full test commands. The four license files under `licenses/` include upstream source references for libraries whose NuGet packages omit their license text. Review them when updating the matching dependency versions in `notices.py`.
