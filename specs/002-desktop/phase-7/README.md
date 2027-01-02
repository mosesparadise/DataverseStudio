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

## T32 · Native reader and accessibility

The Windows walkthrough now reads a single accessibility snapshot per step. If WebView2 replaces a result during activation, reacquire the element from the same window within the original timeout. No step can pass until the expected investigation appears. The [native reader](../../../desktop/ci/phase7-input.ps1) checks expansion, frame search and navigation. Keyboard input requires a disposable hosted runner and the Studio window in the foreground. Treat every unverified observation as pending.

Run this sequence on each edition at 100% and again at 200%. Keep the device resolution fixed and record whether the larger view is native zoom, device scale or an equivalent viewport.

1. From Sales UAT, open the depth-three Warehouse match. Verify four executions across three requests. Use a pointer to select the failing execution. Open Trace messages and expand it. Keyboard focus should move to Collapse. Tab to Hide details.
2. Open Exception. Search for `CheckQuantity` and verify a single occurrence in the six frames. Step through frames and inspect long lines with wrapping off and on. Select text, scroll to the bottom and return to the top. The dialog must stay operable.
3. Press Escape. Focus should return to Expand. Switch to Service QA while another Sales detail is loading. A late response must never restore Sales content. Run the same correlation and verify two Wingtip rows.
4. Record keyboard focus, pointer operation and screen-reader output separately. WPF uses Ctrl+Add. Avalonia also offers a zoom toolbar. The WebView2 check credits doubled magnification only if the same control doubles in height. Electron removes the native menu. A second launch with a 2× device scale verifies pixel ratio and the same walkthrough. This does not establish a user-facing zoom shortcut.

Run `node hosted/client/phase7-reader.mjs "$env:TEMP/comparison"` after the T31 browser installation. The [shared renderer check](../../../hosted/client/phase7-reader.mjs) uses each packaged engine and its own installed client in isolated Chromium contexts. A 1440 × 960 viewport at scale 1 and 720 × 480 at scale 2 cover equivalent layout space. A controlled delay holds a real synthetic details response across the switch. Require an aborted request and no Sales text after releasing it. Only the trusted loopback origin receives the per-launch header. These runs cannot measure a shell shortcut or announce text through assistive technology.

## T33 · Support and maintenance

See the [comparison, raw results and reproducible scoring criteria](comparison.md).

## T34 · Provisional host review

Product and Engineering approved [ADR-07](decision.md) on 2027-01-02. WPF with WebView2 is primary. Avalonia and Electron are fallbacks. The minimum is Windows 11 25H2 x64. Continue support and testing for all three until the project owner explicitly approves a change. The [device and test matrix](test-matrix.md) separates synthetic results from client and live qualification. Confirm the default at G8 after live verification.
