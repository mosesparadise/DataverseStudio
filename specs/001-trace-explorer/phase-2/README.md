# Dataverse Studio · Phase 2 review packet

**Synthetic verification only. G1 and G2 are open.** The project owner authorized [Phase 2 engineering](../../../docs/implementation-plan.md#5-phase-2-search-and-complete-correlation-reads) against synthetic data while provisioning is pending. [G1](../phase-1/README.md) still requires live identity, deployment and security evidence. Keep `Studio:EnableTraceReads` disabled in deployments. No access to a tenant is needed for the checks below.

| Work | What to review |
| --- | --- |
| [T09](t09.md) · FND-01 | Typed search inputs, seven same-row predicates, UTC boundaries, order and a closed projection |
| [T10](t10.md) · NFR-02 | Session-scoped paging, protected next links, limits, interruption, independent exception evidence and recovery |
| [T11](t11.md) · TRC-01 | Original selection, restored scroll and focus, grouped context, isolated rows and separate retrieval progress |
| T12 · Reconciliation | [Independent SQL](reference.py), [frozen query results](reference.json), [API comparisons](../../../hosted/Studio.Web.Tests/ReconciliationTests.cs) and [browser scenarios](../../../hosted/client/tests/trace.spec.ts) |

**Verification record.** Local Release tests passed for 45 catalog cases and 353 web cases, including 20 T12 comparisons and recovery scenarios. The production client build passed 28 unit tests and 30 Chromium scenarios. The backlog marks T09–T12 accepted within the authorized synthetic scope. Gate approval is a separate decision.

## Reproduce from the repository root

Use Python 3.12, .NET 10 and Node 24. The [hosted guide](../../../hosted/README.md) covers the locked restore and Chromium setup. Python's reference check uses the standard library.

```sh
python3 specs/001-trace-explorer/phase-2/reference.py
python3 specs/001-trace-explorer/check_traceability.py
dotnet restore hosted/Studio.slnx --locked-mode
dotnet test hosted/Studio.slnx -c Release --no-restore
dotnet format hosted/Studio.slnx --verify-no-changes --no-restore
cd hosted/client
npm ci --ignore-scripts
npm test
npm run build
npx playwright install chromium
npm run browser
```

Run the [offline OpenAPI validation](../contracts/README.md) in its documented environment. The [catalog workflow](../../../.github/workflows/catalog.yml) checks frozen expectations before running the service suite. The [workspace workflow](../../../.github/workflows/client.yml) exercises the production build and retains synthetic desktop, mobile and partial-read screenshots. The VPS smoke workflow uses a disposable test container. It cannot verify the pending VPS.

## T12 · Two independent query paths

The [raw datasets](../../../hosted/Studio.Web.Tests/Fixtures/README.md) contain 10 Contoso rows and 2 Wingtip rows. The reference interval is **29 December 2026, 09:00 inclusive to 10:00 exclusive UTC**, using the creation timestamp. The SQL path imports these rows into a private in-memory database keyed by dataset and trace ID. It computes expected ordered IDs, class names and exception IDs. The fixtures have millisecond precision. Finer precision is exercised in [query tests](../../../hosted/Studio.Web.Tests/TraceQueryTests.cs).

The hosted API path signs in a synthetic operator through the test host, verifies the profile, and submits the typed query through the actual HTTP endpoints. Studio builds the Dataverse request. An [in-memory HTTP handler](../../../hosted/Studio.Web.Tests/SyntheticTraceSource.cs) evaluates the emitted OData subset against raw fields without accessing the SQLite results. It validates the origin, ordering and projection. Its two-row pages repeat one row. The client of the hosted API checks each ordered prefix, class names, cumulative distinct count, final ID set and classification. This catches both missing rows and organization mix-ups where IDs coincide.

The [browser tests](../../../hosted/client/tests/trace.spec.ts) exercise the built client with controlled HTTP responses. They verify interaction separately from the .NET and SQL comparisons. No synthetic sign-in path or reference file is part of the shipping client.

### Comparison ledger

The [fixture key](../../../hosted/Studio.Web.Tests/Fixtures/README.md) maps each letter to a full GUID and class. The table reports the expected and observed order. The frozen JSON contains all 14 inputs and outputs. **No unexplained mismatches** were observed.

| Case | Dataset | Distinct IDs in retrieval order | Exception IDs |
| --- | --- | --- | --- |
| interval | Contoso | I, J, F, D, E | F, D |
| stock | Contoso | D, B, C, A | D, B, C |
| request | Contoso | D, H | D |
| child | Contoso | D | D |
| wingtip-stock | Wingtip | D, A | None |
| h04-none | Contoso | None | None |
| h04-start | Contoso | E | None |
| present | Contoso | F, D | F, D |
| absent | Contoso | I, J, E | None |
| isolated-i | Contoso | I | None |
| isolated-j | Contoso | J | None |
| zero-duration | Contoso | I | None |
| wingtip-interval | Wingtip | D, A | None |
| wingtip-child | Wingtip | None | None |

### Interruptions and changes

| Scenario | Expected and observed behavior |
| --- | --- |
| H04 · One execution | The class at 09:00 and the depth at 09:15 cannot satisfy a single combined predicate. Removing depth restores E. G at 10:00 stays excluded. |
| C01, C02, H05 · Context | Exact R3 finds D and H in separate groups. Opening D yields D, B, C and A. Returning preserves D and the original search position. Wingtip reuses D and A with its own class names and classifications. |
| H06 · Lost page and cancellation | D and B arrive first. The overlapping page B, C contributes only C. Replaying the same cursor returns the same response without a second source fetch. C, A adds only A. Browser cancellation before the next response preserves the pinned hit. |
| H06 · Absolute expiry | At ten minutes, the old cursor returns 410 before another trace request. An explicit restart uses a fresh reference and reconciles the four IDs. |
| C08 · Classifier interruption | The exception-ID projection fails after D, B and C. The summaries remain available. A is unknown. The interface withholds an exact total. |
| A05 · Limits | [Ledger tests](../../../hosted/Studio.Web.Tests/TraceLedgerTests.cs) exercise resumable and hard limits. No inferred caller is drawn. |
| A06 · Delay and missing hit | A 120-second delay produces no automatic retry. The browser blocks at second 119 and permits an explicit resume at 120. If D has expired, the API returns 404 even when peers are visible. The browser keeps only the original match pinned and offers restart. |
| Late arrival | Withhold A from the first API expansion and restore it on the next. A is the sole addition. A separate browser case introduces a new asynchronous context row only on explicit re-expansion. Neither change alters the original hit set. |

For a mismatch, retain the fixture revision and the failed case name, compare the first differing prefix and the two projections, then rerun against the same inputs. Investigate any unexplained difference before approval. Never update expectations solely to make a failed test pass. Use `reference.py --write` only after a reviewed change to synthetic inputs or query cases.

## Remaining decisions

- **G1 remains open.** Complete the [live matrix](../phase-1/t06-live-matrix.md) and environment-owner and Security reviews. No tenant, external VPS or real consent was tested.
- **Engineering review pending.** Review the [API contract](../contracts/hosted-v1.openapi.json), read limits, memory budget, retry behavior, cancellation, and the fail-closed requirement for interactive sign-in on upstream 401.
- **QA review pending.** Compare the complete and partial sets above, the controlled failures, and the cancellation checks. After G1, repeat against approved stable sandbox data and an independent authorized query. Freeze the reference interval and observation time. Record late arrivals and retention changes separately. Keep private evidence in the restricted review record.
- **G2 decision pending.** Record build, reviewer roles, date, evidence links, outstanding discrepancies and pass or hold. The automated checks do not grant approval. Phase 3 caller inference and timing work remain outside this delivery.
