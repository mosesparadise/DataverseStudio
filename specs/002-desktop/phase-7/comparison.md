# T33 · Windows host comparison

**WPF and Electron are close enough that the deployment policy can change the choice.** WPF leads by 0.95 points for a managed Windows pilot where the organization services Evergreen. Electron had the fastest median startup and smallest resident process tree. It remains viable when WebView2 is unavailable. Avalonia produced the smallest ZIP. Investigate its idle CPU and toolbar accessibility before prioritizing it.

This comparison uses fictional data. No candidate has passed live access, signing, managed workstation or release qualification. Weights are proposed engineering judgments for this pilot. They do not represent approved product thresholds.

## What was measured

Use the [pinned, corrected Windows x64 build](baseline.json) from [one packaging run](https://github.com/mosesparadise/DataverseStudio/actions/runs/53193693360). The ZIP sizes are the direct upload byte counts for those artifact IDs. They exclude any separately installed WebView2 runtime.

[Raw lifecycle records](lifecycle.json) come from the [reviewed T30 job](https://github.com/mosesparadise/DataverseStudio/actions/runs/53196184547/job/164732611547) at [4bad985](https://github.com/mosesparadise/DataverseStudio/tree/4bad9850dd065760e87d750f5b5565b73e4e22d3/desktop/ci). The runner used Windows Server 2025 build 26100, four logical processors, one account, 1024 × 768 at 96 DPI and WebView2 158.0.4370.61. A fresh process and temporary profile were used each time. The file cache remained warm after first use. Launch order rotated. Device identity, user names and process arguments are excluded.

| Observation | WPF | Electron | Avalonia |
| --- | ---: | ---: | ---: |
| ZIP bytes | 115,517,726 | 213,547,553 | 97,193,568 |
| ZIP MiB | 110.17 | 203.65 | 92.69 |
| Ready ms, rounds 1 / 2 / 3 | 7244 / 1371 / 1913 | 907 / 862 / 831 | 2050 / 1747 / 1787 |
| Median ready ms | 1913 | 862 | 1787 |
| Median shell / engine / browser group MiB | 103.2 / 48.2 / 315.5 | 92.9 / 47.4 / 210.8 | 134.7 / 48.5 / 321.0 |
| Median combined working set MiB | 464.27 | 351.88 | 504.64 |
| Median idle CPU, % of one core | 3.13 | 0.00 | 65.49 |
| Median normal / single forced exit ms | 332 / 274 | 1196 / 43 | 426 / 238 |
| Surviving processes across four exits | 0 | 0 | 0 |

Ready means an actionable **Explore sample data** control. Working sets and CPU were measured in the sample picker. Combined working set is the median of per-launch totals and can double-count shared pages. The separately computed component medians need not sum to it. The browser group includes support processes. CPU counters have finite resolution. A zero delta in a 1.5-second interval does not establish zero ongoing cost. Avalonia used 52–75% of a core across the three intervals. Repeat on managed client devices with a longer idle period. The initial 7.2-second WPF launch also warrants a first-run investigation. Neither outlier was discarded.

## Access, fidelity and input

[Trust review](trust.md) and [T31 Windows log](https://github.com/mosesparadise/DataverseStudio/actions/runs/53197081446/job/164735456636) establish the synthetic safety floor. All three engines denied foreign origins, missing credentials and stale launch keys. Each shell's listener refused connections after normal close and forced termination. All three hosts preserved separate results for a reused correlation. An unresolved access, isolation or shutdown failure excludes the candidate regardless of its score. Missing mandatory evidence invalidates the table. These conclusions cover only the offline sample.

[T29 walkthrough](https://github.com/mosesparadise/DataverseStudio/actions/runs/53194479785/job/164727186326) and [T32 input log](https://github.com/mosesparadise/DataverseStudio/actions/runs/53198840220/job/164741072884) cover all three editions. Each produced four Sales executions across three requests over 225 ms, the six-frame exception and only two Service QA executions. All six shared Chromium runs passed keyboard and mouse traversal, text selection, frame search, scrolling, wrap, Escape and cancellation of a delayed detail. No shared reader defect was reproduced in the completed runs.

| Native observation | WPF | Electron | Avalonia |
| --- | --- | --- | --- |
| Initial focus, Tab, Escape, search | Passed at both zoom levels | Passed at both device scales | Passed at both zoom levels |
| User-operated 200% zoom | Ctrl+Add, 32 to 63 px | Unknown. Device scale 2× confirmed, menu removed. | Ctrl+Add, 32 to 63 px |
| Pointer selection, scroll offset and late detail cancellation in the shell | Pending | Passed via Playwright | Pending |
| Screen reader and physical mouse | Pending | Pending | Pending |

A [repeat on main](https://github.com/mosesparadise/DataverseStudio/actions/runs/53199982523/job/164744677415) missed the WPF Escape result and Avalonia Tab position. The completed run above establishes observed behavior, with repeatability on managed devices still open. The harness now requires two consecutive focus observations on the expected control before proceeding. A timeout fails the run without resending the key.

On both WebView2 shells the automation invoked Top, Bottom and Next frame. It did not measure the native scroll offset. The [Avalonia toolbar probe](https://github.com/mosesparadise/DataverseStudio/actions/runs/53198097336/job/164738691002) reported a disabled automation element. Recheck pointer and accessibility activation independently of keyboard zoom. The original Avalonia packaging failure was resolved in the corrected set. Separate renderer-crash recovery and temporary profile cleanup still require review on every host.

## Maintenance and cost

All builds include a self-contained .NET 10 engine. The publisher must ship runtime fixes, update locked dependencies, run the [build and scan pipeline](../../../.github/workflows/desktop.yml), sign and distribute replacements, and maintain rollback and support. Direct desktop access needs no Studio server. Existing Windows, Dataverse and tenant entitlements still apply. No actual support hours, infrastructure invoices, signing price or licensing expenditure were measured.

| Candidate | Update and support responsibility | Platform and license considerations |
| --- | --- | --- |
| [WPF](../../../desktop/Studio.Windows/Studio.Windows.csproj) | Standard WPF WebView2 control. The device needs a serviced Evergreen runtime. Verify its presence, policy and patch level. The publisher updates the SDK and .NET components. | Windows x64 evaluation only. Preserve the WebView2 SDK 1.0.4443.33 notices. Check Microsoft runtime terms before redistributing any installer. |
| [Electron](../../../desktop/electron/package.json) | No shared browser prerequisite. The publisher owns Electron 45.8.3, Chromium and Node security refreshes. Larger transfers and more frequent browser rebuilds can raise deployment cost. | Windows and Linux x64 plus macOS x64 and arm64 build paths. Preserve Electron and Chromium licenses. Additional signing and macOS notarization would require separate qualification. |
| [Avalonia](../../../desktop/Studio.Avalonia/Studio.Avalonia.csproj) | Same Windows runtime prerequisite as WPF with a custom child window, focus and DPI adapter to maintain. Separate integration tests for GTK and WebKit on Linux. | Windows and Linux x64 evaluation paths. Linux requires GTK 3, WebKitGTK 4.1 and X11 or XWayland. Preserve Avalonia 11.3.24 MIT and component notices alongside WebView2 notices. |

Studio uses the [MIT license](../../../LICENSE). Retain [package-specific notices](../../../desktop/ci/notices.py) and review distribution rights for each final signed installer. Cross-platform build paths receive no Windows support credit. They are options, with no client OS certified by this experiment.

## Reproduce the decision

Run `python -B desktop/ci/phase7_score.py` from the repository root. The [calculator](../../../desktop/ci/phase7_score.py) combines the [reviewed observations](observations.json) and raw lifecycle records. A null feature means unknown and earns no credit. A failed or unknown mandatory safety check produces no total.

| Criterion and available points | WPF | Electron | Avalonia |
| --- | ---: | ---: | ---: |
| Fidelity 15 · 5 each for correlation, reader and switch | 15 | 15 | 15 |
| Accessibility 20 · 4 each for shared input, native keyboard, user zoom, native pointer and scroll, screen reader | 12 | 12 | 12 |
| Servicing 25 · 10 for independent browser updates, 10 for a framework browser control without a custom child window, 5 for audited packaging | 25 | 15 | 15 |
| Installation 10 · 5 for Windows x64 and 5 for no separate web runtime | 5 | 10 | 5 |
| ZIP bytes 10 | 8.41 | 4.55 | 10.00 |
| Median startup 10 | 4.51 | 10.00 | 4.82 |
| Median combined working set 10 | 7.58 | 10.00 | 6.97 |
| **Total from unrounded figures / 100** | **77.50** | **76.55** | **68.80** |

For each measured criterion, multiply ten by the smallest observation divided by the candidate value. Idle CPU is reported separately due to the short observation window. The score reflects Windows deployment effort and observed behavior. It is sensitive to small changes. For instance, verifying Electron user zoom alone would raise its score to 80.55. Reassess after client hardware trials, browser policy review and live G8 tests. No numeric advantage can override a failed safety check.
