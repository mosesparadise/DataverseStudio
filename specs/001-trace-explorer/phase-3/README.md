# Dataverse Studio · Phase 3 investigation review

**Synthetic verification complete. G1 and G2 remain open. G3 awaits Product, QA and Security.** The [authorized scope](../../../docs/implementation-plan.md#6-phase-3-correlation-and-protected-inspection) covers synthetic engineering only. No tenant, consent, external VPS or live clock was verified. Keep `Studio:EnableTraceReads` disabled in deployments.

| Work item | Review evidence |
| --- | --- |
| [T13 · TRC-02](t13.md) | Scoped worker, fixture contract, caller rules and observed timing |
| [T14 · UX-01](t14.md) | Synchronized views, keyboard separators, responsive panes and navigation |
| [T15 · INS-01, SEC-01](t15.md) | Membership, projection, masking policy, sample response and negative tests |
| T16 · C01, C03, C06, H08, H09 | [v4 comparisons](../../../hosted/client/tests/walkthrough.test.ts), [review scenarios](../../../hosted/client/tests/review.spec.ts), [inspector scenarios](../../../hosted/client/tests/trace.spec.ts), [service walkthrough](../../../hosted/Studio.Web.Tests/InvestigationWalkthroughTests.cs) and [recording script](../../../hosted/client/tests/recording.spec.ts) |

## Investigation walkthrough

1. Open the Contoso UAT stock reservation at `Warehouse.ValidateAllocation`. One matching execution at depth 3 expands to four rows across three requests. The two synchronous executions in the first request remain peers. Only the original hit carries its match badge.
2. Check the 225 ms observed span, 220 ms of covered time, 5 ms of gaps and 390 ms summed durations. Overlap accounts for the difference. The three exceptions are three recorded observations in one correlation. Neither a transaction outcome nor three independent incidents follows from this evidence.
3. In the calibrated synthetic walkthrough, switch to Operation tree. Follow the inferred caller to `Warehouse.RecalculateAvailability` and then `Warehouse.ReserveStock`. Press **Return to selection**. The allocation is selected again. Switch to Executions and check the ID. Keyboard focus remains inside the evidence panel after following a link.
4. Load **Trace messages**, then **Exception**. The original [v4 sample](../../../v4/src/engine.js) requests 8 units against 5 available and records “Insufficient stock.” Hosted T08 masking reduces the four lines to four `[masked]` markers, and the exception to one. Open neither field automatically. Constructor timing is separate from the execution bar. Hide the detail and exit focus with Escape.
5. In the pricing example, filter to `CalculateTax`. Both possible callers remain listed even when hidden by the filter. Inspect a candidate and return. A tied start, unknown mode, queued row, incomplete retrieval or unverified clock must not establish a caller. A row without a request ID remains a separate operation.
6. Switch from a slow request to another execution. Check that only the second text appears. Repeat after detail permission loss, trace revocation, timeout, markup, an expired row and partial evidence. A pinned search-only hit cannot load details. During throttling, selecting a different group on a narrow screen leaves Groups visible.

**Decision needed for C06.** Literal quantities and the original exception are verified in v4 only. The hosted implementation follows the more restrictive T08 field policy. Product and Security must decide whether that provides sufficient diagnostic value. Retain this discrepancy for G3. Do not weaken the mask or treat the v4 text as a hosted response.

## Reference results

The unit comparisons load the original v4 scripts in a separate JavaScript context. They reverse the projected summary order and compare identities, grouping, order, reasons, metrics and edges. All four default hosted runs and all partial runs return zero inferred edges. The following results use complete fixtures and a 1 ms bound per execution.

| Sample | Executions / requests | Span / sum / covered / gap in ms | Caller evidence |
| --- | --- | --- | --- |
| Stock reservation | 4 / 3 | 225 / 390 / 220 / 5 | Two inferred links, longest execution 200 ms |
| Product catalog import | 25 / 25 | 2650 / 3766 / 2650 / 0 | 24 matching SKU rows under one import, reference SKU P95 82 ms |
| Credit verification | 1 / 1 | Unknown / 32 / unknown / unknown | CheckCredit at depth 3 has no start or recorded ancestor |
| Order pricing | 3 / 3 | 180 / 410 / 180 / 0 | PriceOrder and ApplyDiscount remain candidates for CalculateTax |

The [test-only worker](../../../hosted/client/tests/calibrated.worker.ts) is compiled in memory and installed by Playwright for named fixture cases. The [production worker](../../../hosted/client/src/analysis.worker.ts) has no calibration input. Browser tests serve synthetic API responses to the built client. The ASP.NET walkthrough separately exercises the authenticated API, both production adapters, independent source reconciliation, real masking, subsequent 404 and log checks against synthetic upstream HTTP. Live end-to-end verification remains pending.

## Reproduction and recording

Use Node 24, .NET 10 and Python 3.12. From the repository root run the following commands. The [hosted guide](../../../hosted/README.md) covers browser setup. Use `npm run browser` without the recording option for local Chromium without the Playwright video encoder.

```sh
python3 specs/001-trace-explorer/check_traceability.py
python3 specs/001-trace-explorer/phase-2/reference.py
node --test v4/tests/engine.test.js v4/tests/core.test.js
dotnet restore hosted/Studio.slnx --locked-mode
dotnet test hosted/Studio.slnx -c Release --no-restore
dotnet format hosted/Studio.slnx --verify-no-changes --no-restore
cd hosted/client
npm ci --ignore-scripts
npm test
npm run build
npx playwright install --with-deps chromium
STUDIO_RECORD=1 npm run browser
```

Local verification passed 45 catalog, 390 web, 57 client and 50 Chromium tests. The SQLite reference checked 14 source cases. The [Hosted workspace workflow](../../../.github/workflows/client.yml) retains synthetic screenshots and the stock interaction recording in `synthetic-workspace-<run ID>` for 14 days. Locally the recording is under `hosted/client/test-results/recording-*/video.webm`. Recreate it from the reviewed commit if it expires. Use only synthetic data for recording.

## Gate record

The engineering backlog records T13–T16 as accepted within the authorized synthetic scope. Human signatures are outstanding. Record the reviewed commit, date, evidence, exceptions, reviewer and pass or hold for each decision.

| Review | Status | Remaining evidence or decision |
| --- | --- | --- |
| [G1](../phase-1/README.md) | Open | Approved VPS and sandbox provisioning, live identity and permission matrix, environment-owner and Security reviews |
| [G2](../phase-2/README.md) | Open | Independent live query reconciliation after G1, Engineering and QA decisions |
| G3 · Product | Awaiting review | Review the selected investigation, source facts and usefulness of the restricted detail display |
| G3 · QA | Awaiting review | Reproduce the comparison and recording, review failure cases and evidence limits |
| G3 · Security | Awaiting review | Review projection, masking, no-store responses, access loss, log controls and the C06 decision |

G3 remains unsigned. Keep inferred links off for any organization without a separately verified timing bound. A stale selection, unsupported link or unmasked field blocks acceptance. Preserve identifier grouping, withhold inference and rerun the affected cases before reconsidering.
