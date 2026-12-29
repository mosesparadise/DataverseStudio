# Dataverse Studio · Phase 0 review

**G0 decision pending** · v4 Trace Explorer · [Implementation plan](../../../docs/implementation-plan.md#3-phase-0-baseline-and-specifications)

The v4 source reproduced the distributed HTML byte for byte. All 47 original tests and the simulated connection walkthrough passed. **Product and Engineering still need to approve the baseline and the order of the gaps.** No hosted feature, live identity or pilot has been approved. Keep subsequent work limited to isolated fixtures and contracts until the gate is resolved.

## Review queue

| Work | Evidence ready | Outstanding decision |
| --- | --- | --- |
| T01 · QA | [Run record](evidence/results.json), [33 file hashes](reference.json) and [replay guide](../../../tools/phase0/README.md) | Independent QA review of the reproduced build and failure history. |
| T02 · Product | [Evidence matrix](requirements.md) covers all 16 requirements. One is demonstrated, 14 are partially demonstrated and one is proposed. | Support validates the examples. Product confirms priority and records disagreements. |
| T03 · Engineering | [Six proposed decisions](decisions.md), [OpenAPI 3.1 draft](../contracts/hosted-v1.openapi.json), [wire examples](../contracts/README.md) and [domain fixtures](../fixtures/README.md) | Review each decision, including masking, timing uncertainty, read limits and contract versions. |
| T04 · Platform | [Access request and review windows](access-request.md), [CI workflow](../../../.github/workflows/phase-0.yml) and isolated harness | Name the environment owner, submit the secure request, confirm bookings and run CI in GitHub after publication. |

T01 precedes T02, which precedes T03. Their evidence is prepared together for sequential review. T04 proceeds independently. The [backlog](../backlog.csv) distinguishes review from acceptance.

## T01 · Verification record

**Run** · 2026-12-29 11:30:38–11:31:14 UTC, clean temporary copy, Linux, Node 24.22.3, Python 3.12.14 and Chromium 156.0.8078.79. Dataset v1 uses a fixed clock and synthetic Contoso UAT rows. Browser walkthrough profiles simulate identities, directories and upstream responses. No customer tenant, real role or trace data was used.

| Check | Expected | Observed evidence |
| --- | --- | --- |
| Reference integrity | Exact original ZIP and every member, earlier engine unchanged | [All 33 matched](evidence/results.json) including the license. [Rebuilt HTML](evidence/build.txt) matched all bytes. |
| Client and correlation | 25 original checks | [25 passed](evidence/client.txt) |
| LAB-01 · H01 | Seven offline browser checks, including duplicate import, literal markup, partial coverage and export exclusions | [Seven passed](evidence/offline.txt) |
| Adapter | 15 simulated server checks | [15 passed](evidence/adapter.txt) |
| Browser walkthrough | One run, 66 simulated reads, status and scope transitions | [Passed](evidence/walkthrough.txt) including switching, sign-out, stale tabs and revocation |
| Additional domain tests | Preserve grouping, uncertainty, partial reads, overlap and report populations | [18 passed](evidence/fixtures.txt). A single stock hit expanded to four executions across three requests. Their durations sum to 390 ms in a 225 ms window. |
| Hosted API proposal | Validate schema examples and deny malformed bodies | [Seven operations](evidence/contract.txt), 12 success exchanges, 14 error exchanges and 15 rejected shapes passed the offline validator. |
| Traceability | Every PRD ID, task and example mapped | [16 requirements, 28 tasks, 32 scenarios and 51 links](evidence/traceability.txt) verified. [Checker tests](evidence/traceability-tests.txt) rejected 12 altered copies. Gherkin is review material. |
| Test isolation | Exclude local settings, credentials and original HTML from the build input. Reject a changed engine or invalid ZIP. | [Four controls passed](evidence/isolation-tests.txt). |

**Rebuilt HTML SHA-256** · `c315acc3e385babea9965fa601c841f97e9a6adc377cc952e16e5a22aae61a50`

**Engine SHA-256** · `2dd6dc1ab167ba14f1f00091ab3efaeb6273f1508a4427c51a0a27a9d9fde62c`

**Original application ZIP SHA-256** · `ba59cd29d4d85c320bd07ac291ca3dead55682089fb5fd6dd2e41525987763c7`

**Failure history** · The [first installation](evidence/initial-install-failure.txt) failed at registry DNS resolution because the clean environment omitted the workspace proxy. The harness now forwards proxy settings only during locked package installation. The rerun passed, including a replay with freshly installed Python dependencies. The workflow YAML and shell syntax were checked locally. No remote Actions run is claimed.

## Proposed gap order

| Order | Risk and disposition | Responsible role and checkpoint |
| --- | --- | --- |
| 1 | **Critical** · v4 can deliver both unmasked diagnostic fields and accepts an omitted session generation. Restrict the adapter to trusted non-production testing. Enforce per-user profiles, mandatory generation and server-authorized single-field masking before any hosted use. | Security and service · G1, recheck at G3 |
| 2 | **High** · A bounded search can miss matching rows. Compare distinct IDs with an independent authorized read. Require explicit partial state, cancellation and scoped resume without duplicates. | Service and QA · G2 |
| 3 | **High** · An uncertain parent or substitute selection could mislead support. Keep live inference off until calibrated, prohibit unsupported links, and show an unavailable row without silently selecting another. | Engineering and support · G3 |
| 4 | **High** · Real performance, accessibility, audit controls and withdrawal remain unverified. Require all 11 P0 controls before pilot entry. | Product, security and operations · G4 |
| 5 | **Release condition** · Defer reusable views, authorized links, comparison and reporting until owner isolation and population semantics are verified. | Product and QA · G5 for four P1 requirements |

## Decision log

| Accountable reviewer | Decision sought | Status and owner |
| --- | --- | --- |
| Support | Confirm the [review prompts](requirements.md#support-review-prompts) and attach any disputed scenario IDs. | Pending · reviewer unassigned |
| Product | Accept or hold the 16 classifications, pilot scope and proposed gap order. | Pending · owner unassigned |
| Engineering | Accept or hold the exact build and ADR-01–ADR-06, proposed API draft 1 and fixture v1. | Pending · owner unassigned |
| Platform and environment owner | Confirm request routing, access window, booking references and rollback contact. | Pending · provisioning may remain open at G0 |

For each decision record the reviewer, date, candidate digest, outcome, rationale and evidence reference. Resolve any conflicting example against the [specification](../spec.md) before signing. Use the [gate template](../gate-record.md) for subsequent candidates. No owner or calendar date has been inferred from a connected account.

**Fallback** · No deployment changed. If a digest or behavior differs, preserve the failed output, stop acceptance and reproduce the original ZIP in a new directory. Keep the previous v4 file available offline. Confirm rollback ownership before any live validation. Do not open G1 without approved access to both sandboxes, two permitted identities, one denied identity and a controlled nested operation.
