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
