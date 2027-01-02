# DES-09 · Desktop Trace Explorer qualification

**Synthetic only.** [G8 remains open](../phase-8/g8.md). Use the same reviewed builds for WPF with WebView2, Avalonia and Electron. Support for all three continues. Never use a rehearsal to approve a live environment, change the default or publish a release.

## T42 · Search and recovery

Compare independently declared trace identifiers from a fixed half-open UTC interval with the ordered pages served by the engine. Distinguish filtered hits from all authorized context rows. The same execution on two pages counts once. A changed duplicate must keep the first observation, include new rows and report partial retrieval. An explicit absence predicate is still evidence for a delivered row. An interrupted classification without that predicate leaves unmatched exceptions unknown.

During an in-flight page, cancel after receipt starts, retry the acknowledged cursor and replay a lost response. Require no duplicate, skipped row or extra source read. At ten minutes reject the expired cursor. Hold each request until the longest outstanding throttle expires. A premature retry must report the remaining time without extending it. On deletion never silently select another execution.

### Independent synthetic ledger

[Phase9SearchTests](../../../desktop/Studio.Engine.Tests/Phase9SearchTests.cs) fixes 3 November 2026 at 09:00:00 through 09:01:00 UTC, excluding the upper bound. The fictional HTTP responder uses explicit OData filters and a separate source table. The oracle lists the numeric part of each deterministic fixture GUID in descending creation order.

| Operation | Expected distinct IDs | Check |
| --- | --- | --- |
| Time window | 4, 3, 2 | Include the lower bound, exclude the upper bound. |
| Window filtered to Update | 3, 2 | Both are original hits. |
| Trace 3, request 32, missing trace 99 | 3 / 3 and 2 / empty | Exact IDs bypass the window. |
| Correlation 10 or expand hit 3 | 5, 3, 2, 1 | Context crosses both bounds. Never include unrelated 4. |
| Exception evidence for correlation 10 | 5, 3 | Report absent only after completed classification or an explicit absence filter. |

[Phase9RecoveryTests](../../../desktop/Studio.Engine.Tests/Phase9RecoveryTests.cs) exercises the ten-minute ledger lifetime with a controlled clock, interruption and retry boundaries. The [Windows package runner](../../../desktop/ci/phase8.py) loads the actual assemblies for each edition in separate test processes. Run locally with `dotnet test desktop/Studio.Engine.Tests -c Release`.

**Live follow-up.** After G8, freeze a comparable interval with the owner. Under each authorized identity, query the same filters, the unfiltered correlation and exception IDs independently. Follow every page. Record distinct counts, unexplained differences by alias and retrieval warnings separately from the owner’s protected ID ledger. Investigate source drift before accepting any mismatch. No body text or real identifiers belong in CI or Linear.

## T43 · Correlation and uncertainty

Use an independent order-reservation record. Two Create steps A and B are peers in request 1 at depth 1. Update steps C and D in request 2 at depth 2 are both original hits. Request 3 creates a ledger entry at depth 3 with one exception. Request 4 sends an asynchronous notification at depth 1. Expect six executions, four operations, 660 ms observed span, 240 ms covered and 420 ms uncovered. The sum of overlapping durations is 489 ms.

Expect no inferred edges in a shipped worker. An isolated test may supply a separate calibration to demonstrate that request 2 still has two possible callers while C can account for request 3. This never calibrates a real environment. Withhold callers on partial data. Isolate an invalid correlation as a single execution. Reject combining it with a neighbour, calibration in a worker payload or a row from another correlation.

Replay both packaged [sandbox records](../phase-8/sandboxes.json) in either order. Assert the same execution groups, peers, messages, depth, exception evidence, timing and unresolved relationships. A shared correlation ID in Service QA cannot introduce a Sales execution.

### Reconciliation evidence

| Independent record | Expected and observed in the synthetic checks |
| --- | --- |
| [Order reservation](../../../hosted/client/tests/phase9-graph.test.ts) | Chronological A, B, C, E, D, F. C and D remain hits. A and B are candidate callers for request 2. No edge is inferred by default. |
| [Packaged worker](../../../desktop/ci/phase9-correlation.mjs) | The engine serves four executions in three Sales requests and two executions in two Service requests. Each graph matches its reversed input. No edges appear. Queued work remains asynchronous. |
| [Interrupted investigation](../../../hosted/client/tests/review.spec.ts) | Both original matches remain pinned or retrieved. Missing selected rows have an explicit incomplete explanation. Partial totals count known exceptions and withhold the final total. |

For live verification compare each authorized execution ID, request membership, message, depth, mode and observed interval against the owner’s independent operation record. Preserve disagreement, missing associations and incomplete coverage in the signed comparison. Keep timing inference off until a separate environment calibration is reviewed.

## T44 · Protected reader

C06 is a sample-only walkthrough. The expected desktop behavior for L01 is masked fields on demand for an entitled reader, metadata alone for a summary user and no workspace for a denied user. A request for an original value must fail in every role. The field must belong to the current investigation and generation. A selection, session or scope change must remove the previous text and any expanded dialog. L02 must also withhold late responses, markup as active content and any input the masker cannot handle. A missing exception is absent, never an old exception.

Require literal sample rendering, find, wrap, scroll, frame traversal, exception summary, collapse and focus return. Repeat with full examples exclusively in the offline data set. Product and Security approval of the live policy and the L01/L02 runs on provisioned, least-privilege accounts are **pending**. Neither the samples nor a successful synthetic run grant permission to display originals.

| Scenario | Expected result and regression evidence |
| --- | --- |
| C06 | [Per-package checks](../../../desktop/engine-check.mjs) read the fictional 8 requested vs 5 available, six exception frames and code 0x80040265. The other organization issues a ticket with no exception. The desktop walkthroughs exercise the expanded reader. |
| L01 simulation | [Role tests](../../../desktop/Studio.Engine.Tests/Phase9DiagnosticTests.cs) pass the same sample through the Dataverse adapter and expect only server-generated markers. Denied original requests make no field call. The client accepts only complete marker lines or empty lines when labeled masked. |
| L02 simulation | Expire the investigation and then the session while reading. Force masking failure and reject malformed replies. Reusing an old investigation in the other organization returns stale read even for the same trace ID. [Reader scenarios](../../../hosted/client/tests/diagnostics.spec.ts) require immediate dialog and query removal on switch. |
| Long logs | Jump through a 2,507-line sample by keyboard. Announce position without quoting the line. Keep one active line in source view and preserve exact text during find and wrap. Frame navigation and summaries depend on the supplied text. Never reconstruct frames from masks. |

Run the desktop assembly tests, then run `npm test` and the Playwright diagnostics, trace and recovery suites in `hosted/client`. Use only approved, sanitized live observations for the separate decision. A disclosure or lingering field blocks G9.

## T45 · Reports and handoff

Count the original search population once across 16 half-open intervals. Preserve missing timings and unknown exceptions. Compare with independently calculated nearest-rank percentiles and sample counts. Adding context during drill-down must leave the original report unchanged. Compare distinct groups in click order. Remove personal notes and comparison state on a scope change.

Only the four scoped identifiers may travel in a desktop fragment. An authorized second subject must resolve and expand a fresh search under their own access. Summary-only recipients must not inherit the sender’s fields. Denied identities, wrong scope, deleted traces and changed correlations must return no selection, even when a row with the same trace ID exists. Losing a target between resolution and expansion must not substitute another execution.

| Rehearsal | Evidence and checks |
| --- | --- |
| [Midnight invoices](../../../hosted/client/tests/phase9-report.test.ts) | 24 original hits, 22 timed, 1,200 ms total, median 10 ms and P95 20 ms. Five known exceptions, 19 unknown before classification, zero unknown after. Check all 16 intervals, two outside and one fallback timestamp. Omit percentiles on partial inputs and P95 below 20 timed samples. |
| [Return from Analytics](../../../hosted/client/tests/analytics.spec.ts) | The 24 catalog hits plus one expanded parent retain the original P95 of 82 ms. After navigating to another row via a report, restore the earlier hit and list offset without a new read. Do not restore any protected body. |
| [Compare and forget](../../../hosted/client/tests/bookmarks.spec.ts) | Check order, cumulative work, distinctness, private notes, revocation during reopen and clearance of both sides on switch. |
| [Handoff](../../../desktop/Studio.Engine.Tests/Phase9HandoffTests.cs) | A different subject and Dataverse user resolve the same IDs under their own summary permission. An old handle fails. A denied recipient cannot read. The packaged process rejects wrong-scope and missing selections. The Electron walkthrough captures the actual fragment in memory and verifies exact reopening and refusal across environments. |

On provisioned sandboxes repeat the aggregate comparison against a protected independent ledger with the same interval and filters. Have a different permitted account open a controlled fragment, repeat with denied access, then confirm withdrawal and deletion. Retain only sanitized counts and outcomes. Live reconciliation remains pending.
