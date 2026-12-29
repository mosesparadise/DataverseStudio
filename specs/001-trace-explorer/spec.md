# Trace Explorer specification and verification ledger

**Version 4 · G0 approved on 2026-12-29.** The local v4 application is the reference for Phase 1. Product and Engineering selected an [external Linux VPS](phase-1/hosting.md). Live verification and G1 approval remain open.

Use the [product requirements](../../docs/product-requirements.md), [technical design](../../docs/technical-design.md) and [phased implementation plan](../../docs/implementation-plan.md) together. A requirement defines the intended outcome. A scenario is an example. A passing test of v4 provides a baseline for the specific behavior exercised.

## Phase 0 review

Start with the [G0 evidence and decisions](phase-0/README.md). The [requirement matrix](phase-0/requirements.md), [approved decisions](phase-0/decisions.md), [API](contracts/README.md) and [correlation fixtures](fixtures/README.md) form the implementation baseline. Reviewers can compare the [access request](phase-0/access-request.md) and [test evidence](phase-0/evidence/results.json) against each condition below.

## Scope

The investigator must verify a destination, locate a row, open its accessible correlation and explain observed relationships without disclosing another account’s data. Start with commercial Dataverse Online, two approved sandboxes and one active identity and organization per session. Additional directories require separate approval. Do not modify Dataverse records or registrations.

### Invariants

1. Bind all queries, caches, continuations, detail requests and worker responses to the verified active session. A copied identifier is never an authorization grant.
2. Preserve every distinct trace ID within scope. Isolate unusable correlation IDs. Do not manufacture missing executions. A request can contain several peer steps.
3. Apply predicates to one row. Keep the search population separate from expanded context and report snapshots. Display-only filtering cannot strengthen caller evidence.
4. Accept trusted explicit evidence only after identity and cycle checks. Infer only from complete, calibrated synchronous evidence with one agreed caller. Leave ambiguous, uncalibrated or conflicting relationships unresolved.
5. Distinguish retrieval completeness, capture coverage, exception evidence and business outcome. No blank field establishes success.
6. Suppress unauthorized detail before transmission. Store no diagnostic bodies in logs, shared links or persistent browser storage. Keep the raw local connector restricted to trusted sandbox engineering.
7. The hosted release excludes import, diagnostic export, writes, raw reveal, live timing inference without calibration and automatic external telemetry joins. Maintain the offline reference separately.

## Change process

1. Copy [the change template](change-template.md). Choose a work item in the [backlog](backlog.csv), confirm its predecessor tasks and gate, and link the requirement and decision owner.
2. Write or revise a [connection example](acceptance.feature), [correlation example](correlation.feature) or [release example](hosted.feature). Include both expected and adverse outcomes. Resolve conflicts before starting implementation.
3. Update the contract and specify the fixture. Add a failing target test or characterize the already correct reference behavior. Implement one end-to-end change. Store only sanitized evidence.
4. Run `python3 specs/001-trace-explorer/check_traceability.py` from the project root. It checks identifiers, links between work and examples, and dependency order. It does not run behavior tests.
5. Run the relevant tests in the [baseline guide](baseline.md), add candidate checks and complete a [gate record](gate-record.md). A reviewer must verify the build and the evidence. Record unresolved items as blocked.

## Requirement ledger

All references below use paths relative to `v4/`. Feature files are reviewable Gherkin examples. There is no Cucumber runner in the reference. Implement executable tests for the hosted candidate or attach an independently reviewed manual record as appropriate.

| ID | First gate | Reference evidence | Required candidate evidence |
| --- | --- | --- | --- |
| LAB-01 | G0 | `tests/offline-ui.py` exercises duplicate import, partial coverage, literal text and export. | Offline artifact reproducible, no network, no hosted file routes. |
| ENV-01 | G1 | `server/server.test.mjs` checks claims, organization and read privilege. | Two allowed sandboxes, denied identity, empty success, target mismatch and optional settings denial. |
| ENV-02 | G1 | `server/browser-smoke.mjs` exercises a shared cookie, stale tab, switch and Back. | Delayed old-account response, cancelled sign-in, required generation checks and real account rotation. |
| SEC-01 | G1 | Summary projection excludes bodies. Live v4 detail returns unmasked fields. | Direct role denials, mask failure, payload-free logs and disabled reveal. Recheck protected detail at G3. |
| FND-01 | G2 | Typed GUID and UTC window queries, same-row local predicates. | Source filters, time boundaries, match-only cards and independent ID comparison. |
| TRC-01 | G2 | Engine fixtures and simulated browser expansion retain hits. | Cross-window expansion, stable selection and deduplication under changed pages. |
| NFR-02 | G2 | Bounded batches, partial and expiry warnings, retry. | Streamed progress, cancellation, resume, cursor scope and expiry. |
| TRC-02 | G3 | `tests/engine.test.js` and `tests/core.test.js` cover ambiguity, cycles, calibration and grouping. | Typed worker parity with v4 across order permutations and all counterexamples. |
| UX-01 | G3 | Offline UI suite exercises three splitters, stacked panes, focus and keyboard controls. | Selected identity survives sorting, resizing and view changes. A textual path remains available. |
| INS-01 | G3 | Offline inspector and simulated escaped detail. | Only the current authorized masked field returns. No stale detail. Constructor time is separate. |
| NFR-01 | G4 | Tested interactions from 320 to 1366 pixels. | Representative P95, 200 percent zoom, screen reader and manual accessibility review. |
| OPS-01 | G4 | Local operational controls are limited. | Rollback, sanitized telemetry, stop conditions and signed pilot scorecard. |
| FND-02 | G5 | Demo filters are reusable across sample profiles. | Private scoped criteria, time recomputation, rename, deletion and denied access. |
| INS-02 | G5 | Simulated link reload. Missing targets can result in a fallback selection. | Separate recipient, exact row membership and empty detail on missing targets. |
| WRK-01 | G5 | Live tab bookmarks, notes and comparison. | Fresh authorization, no access after switch, partial side labels and no misleading differences. |
| REP-01 | G5 | Timing and catalog pivot regression cases. | Independent totals, sample limits, unknown evidence and scope retention. |

G6 rechecks every enabled requirement and the deployment record. The [28 work items](backlog.csv) use role assignments and estimated windows. They do not represent a committed delivery date or approved deployment.
