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

## T30 · Windows startup, idle use and shutdown

Run the following in Windows PowerShell 5.1 on the same disposable Windows device after preparing the matched set. Keep one interactive user session, monitor and DPI setting. Allow the test to close only the processes it starts. The fourth round deliberately terminates each shell. Discard the runner afterwards since forced termination can leave temporary profiles behind.

```powershell
./desktop/ci/phase7-lifecycle.ps1 "$env:TEMP/comparison"
python -B desktop/ci/phase7_metrics.py "$env:TEMP/comparison/lifecycle.json"
```

* Rotate the launch order across three rounds. Time each fresh process from launch to an enabled, on-screen **Explore sample data** control using the Windows accessibility tree. Electron uses its renderer accessibility switch. No debugger is attached. Cold means a new process and application profile. Windows and antivirus caches remain in place. The 100 ms poll and accessibility overhead are included.
* Open the sample environment picker and verify **Connect to Sales UAT**. After one second to settle, measure CPU time over at least 1.5 seconds. One core at full utilization would use the entire interval. Snapshot working set in bytes per process. Summed resident memory can count shared pages multiple times. The renderer group includes Chromium helpers, GPU and the WebView2 browser process. Require an actual renderer, engine and shell. No process arguments or user names are recorded.
* Close the main window normally and require exit code zero. In the separate fourth round terminate just the shell. Measure until every retained process handle signals exit, with a 15 second deadline and a further check for late children. Reject changed inventory, missing groups, DPI changes and orphans. A forced exit is never included in a normal median.
* The job log contains the raw `T30 device` and `T30 sample` records. Compare medians **within one job only**. These short tests describe the runner and sample picker. Repeat on supported client hardware before setting a performance budget.

## T31 · Native and engine authorization

Read the [trust review and failure criteria](trust.md). From a verified T29 directory, run the following before the T30 lifecycle check. The second browser owns an independent test origin. Only synthetic sessions are created.

```powershell
./hosted/client/node_modules/.bin/playwright.cmd install chromium --only-shell
node hosted/client/phase7-boundary.mjs "$env:TEMP/comparison"
```

Require two launches per packaged engine, positive controls around the denied requests and an unreachable previous endpoint. The lifecycle check independently verifies the listeners of the running native applications using a client without launch credentials. Any unauthorized response carrying session data or an open listener after exit fails the comparison.
