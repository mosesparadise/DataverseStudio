# Windows host comparison

## T29 · Matched sample baseline

Use the WPF, Electron and Avalonia entries in [baseline.json](baseline.json) from [the first integrated Windows build](https://github.com/mosesparadise/DataverseStudio/actions/runs/52987833322). The commit identifies the engine and UI source. SHA-256 values identify the distributed ZIPs. The other hashes pin the fictional datasets, sample code, walkthrough and launcher with LF line endings. The additional comparison scripts run outside the installed applications.

### Reproduce the comparison

Use a disposable Windows x64 test device with WebView2 Evergreen, Python 3.12+, Node 24 and the locked client dependencies. Keep the same account, display and scale for all three runs. Close other copies. Do not sign in, configure a publisher ID, use customer data or run the browser automation on a shared workstation. The launcher enables a temporary loopback automation port for one host at a time.

From a clean checkout, install dependencies and place the three original ZIPs in a new comparison directory outside the repository. Keep their exact names. Alternatively, add `--download` to the Python command with a read-only authenticated GitHub CLI while Actions retains the files.

```powershell
npm ci --prefix hosted/client --ignore-scripts --no-audit
python -B -m unittest discover -s desktop/ci
python -B desktop/ci/phase7.py "$env:TEMP/comparison"
if ($LASTEXITCODE) { throw 'Incomplete or mismatched set' }
$env:PW_CHROMIUM_ATTACH_TO_OTHER = '1'
node hosted/client/phase7-windows.mjs "$env:TEMP/comparison"
```

The [workflow](../../../.github/workflows/phase7.yml) downloads the pinned artifacts. If they expire, use a retained exact set or deliberately review and replace the complete baseline with a single new build, then repeat every comparison. Never combine attempts. Reject altered ZIPs before extraction, missing runtime assets, mismatched engine or client files and changed fixture inputs.

### Expected observations

1. Open **Explore sample data**, connect to Sales UAT and run the sample in Trace Explorer. Open Warehouse.ValidateAllocation. The depth-three match expands to four executions in three requests with 225 ms observed span.
2. Inspect eight requested units, expand Trace messages, select Exception, verify six frames and search for CheckQuantity. Navigate to a frame and use Escape to return.
3. Change to Service QA. The same identifiers yield two Wingtip executions. Sales details must be gone. Disconnect and verify the landing screen.

A passing [sample walkthrough](../../../hosted/client/phase7-sample.mjs) exercises the packaged shell, local engine and renderer. Record each result with its workflow run, host and revision. An automation failure does not qualify the affected host. These results do not establish live authentication, physical workstation performance, assistive technology quality or release approval.
