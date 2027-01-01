# Windows host comparison

## T29 · Matched sample baseline

Use the WPF, Electron and Avalonia entries in [baseline.json](baseline.json) from [the corrected Windows evaluation build](https://github.com/mosesparadise/DataverseStudio/actions/runs/53193693360). The commit identifies the engine and UI source. SHA-256 values identify the distributed ZIPs. The other hashes pin the fictional datasets, sample code, walkthrough and launcher with LF line endings. The additional comparison scripts run outside the installed applications.

The [original PR #27 set](https://github.com/mosesparadise/DataverseStudio/actions/runs/52987833322) failed the [native comparison](https://github.com/mosesparadise/DataverseStudio/actions/runs/53193170258). Avalonia could not create the layered child window for WebView2. Its Windows apphost now declares OS compatibility and retains as-invoker privileges. The package check rejects a missing compatibility declaration. Repeat the comparison with **all three** new packages. The draft release remains outside this evaluation.

### Reproduce the comparison

Use a disposable Windows x64 test device with WebView2 Evergreen, Python 3.12+, Node 24 and the locked client dependencies. Keep the same account, display and scale for all three runs. Close other copies. Do not sign in, configure a publisher ID, use customer data or run the browser automation on a shared workstation. Use Windows UI Automation on the WebView2 hosts. Only Electron receives a temporary loopback automation port.

From a clean checkout, install dependencies and place the three original ZIPs in a new comparison directory outside the repository. Keep their exact names. Alternatively, add `--download` to the Python command with a read-only authenticated GitHub CLI while Actions retains the files.

```powershell
npm ci --prefix hosted/client --ignore-scripts --no-audit
python -B -m unittest discover -s desktop/ci
python -B desktop/ci/phase7.py "$env:TEMP/comparison"
if ($LASTEXITCODE) { throw 'Incomplete or mismatched set' }
node hosted/client/phase7-windows.mjs "$env:TEMP/comparison"
```

The [workflow](../../../.github/workflows/phase7.yml) downloads the pinned artifacts. If they expire, use a retained exact set or deliberately review and replace the complete baseline with a single new build, then repeat every comparison. Never combine attempts. Reject altered ZIPs before extraction, missing runtime assets, mismatched engine or client files and changed fixture inputs.

### Expected observations

1. Open **Explore sample data**, connect to Sales UAT and run the sample in Trace Explorer. Open Warehouse.ValidateAllocation. The depth-three match expands to four executions in three requests with 225 ms observed span.
2. Inspect eight requested units, expand Trace messages, select Exception, verify six frames and find CheckQuantity. Navigate to a frame and return via Collapse or Escape.
3. Change to Service QA. The same identifiers yield two Wingtip executions. Sales details must be gone. Disconnect and verify the landing screen.

A passing [sample walkthrough](../../../hosted/client/phase7-sample.mjs) exercises the packaged shell, local engine and renderer. Record each result with its workflow run, host and revision. An automation failure does not qualify the affected host. These results do not establish live authentication, physical workstation performance, assistive technology quality or release approval.
