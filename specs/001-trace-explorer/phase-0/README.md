# Dataverse Studio · Phase 0 review

**G0 passed · 2026-12-29** · v4 Trace Explorer · [Implementation plan](../../../docs/implementation-plan.md#3-phase-0-baseline-and-specifications)

Product and Engineering approved the v4 baseline, all 16 requirements, the priority order and ADR-01 through ADR-06. **ADR-01 uses an external Linux VPS in place of Azure App Service.** The decision authorizes Phase 1 implementation. Live sandbox access, G1 acceptance and pilot release require separate evidence and approvals.

## Work and disposition

| Work | Evidence | Disposition |
| --- | --- | --- |
| T01 · QA | [Run record](evidence/results.json), [33 file hashes](reference.json) and [replay guide](../../../tools/phase0/README.md) | Accepted at G0. The rebuilt HTML matched the original byte for byte. |
| T02 · Product | [Evidence matrix](requirements.md) for 11 P0, four P1 and one reference requirement | Accepted at G0. One demonstrated, 14 partially demonstrated and one proposed behavior describe the local prototype. |
| T03 · Engineering | [Six decisions](decisions.md), [OpenAPI draft 1](../contracts/hosted-v1.openapi.json), [wire examples](../contracts/README.md) and [domain fixtures v1](../fixtures/README.md) | Accepted at G0 with the [VPS hosting decision](../phase-1/hosting.md). |
| T04 · Platform | [Access request and review windows](access-request.md), [CI workflow](../../../.github/workflows/phase-0.yml) and isolated harness | CI passed. Provisioning, test identities and scheduling remain open. |

The [backlog](../backlog.csv) tracks engineering work separately from the [live G1 review](../phase-1/README.md). The [original reference commit](https://github.com/mosesparadise/DataverseStudio/commit/2982a6a7e644973f52dd747a83b16c5069e337dd) preserves the pre-approval files. The review input hashes in the archived run refer to that checkout, before the decision and status updates. Use its checkout line endings, including CRLF for the backlog.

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

**Failure history** · The [first installation](evidence/initial-install-failure.txt) failed at registry DNS resolution because the clean environment omitted the workspace proxy. The harness now forwards proxy settings only during locked package installation. The rerun passed, including a replay with freshly installed Python dependencies. The workflow YAML and shell syntax were checked locally. Both GitHub checks passed before the squash merge. The [main branch verification](https://github.com/mosesparadise/DataverseStudio/actions/runs/52516680607) also passed.

## Approved gap order

| Order | Risk and disposition | Responsible role and checkpoint |
| --- | --- | --- |
| 1 | **Critical** · v4 can deliver both unmasked diagnostic fields and accepts an omitted session generation. Restrict the adapter to trusted non-production testing. Enforce per-user profiles, mandatory generation and server-authorized single-field masking before any hosted use. | Security and service · G1, recheck at G3 |
| 2 | **High** · A bounded search can miss matching rows. Compare distinct IDs with an independent authorized read. Require explicit partial state, cancellation and scoped resume without duplicates. | Service and QA · G2 |
| 3 | **High** · An uncertain parent or substitute selection could mislead support. Keep live inference off until calibrated, prohibit unsupported links, and show an unavailable row without silently selecting another. | Engineering and support · G3 |
| 4 | **High** · Real performance, accessibility, audit controls and withdrawal remain unverified. Require all 11 P0 controls before pilot entry. | Product, security and operations · G4 |
| 5 | **Release condition** · Defer reusable views, authorized links, comparison and reporting until owner isolation and population semantics are verified. | Product and QA · G5 for four P1 requirements |

## Decision log

The project owner explicitly approved G0 for both Product and Engineering on 2026-12-29. The decision applies to the v4 HTML digest above. The reference merge and automated checks supply evidence. The owner’s approval records the gate decision.

| Role | Decision and scope | Date or remaining action |
| --- | --- | --- |
| Product | Pass · Accept the reference behavior, 16 requirement classifications, pilot and release priorities, and gap order. | 2026-12-29 |
| Engineering | Pass · Accept the reproduced build, ADR-01 through ADR-06, API draft 1 and fixture v1. Use an external Linux VPS for ADR-01. | 2026-12-29 |
| Support | A separate support walkthrough has no recorded outcome. | Follow the [review prompts](requirements.md#support-review-prompts) and report disputed scenario IDs. |
| Platform and environment owner | Sandbox access and scheduling remain open under T04. | Confirm the secure provisioning request, access window and rollback contact. |

Record any disputed behavior against the [specification](../spec.md) and use the [gate template](../gate-record.md) for subsequent candidates.

**Fallback** · No deployment changed at G0. If a digest or behavior differs, preserve the failed output, pause promotion and reproduce the original ZIP in a new directory. Keep the previous v4 file available offline. Confirm rollback ownership before live validation. G1 requires approved access to both sandboxes, two permitted identities, one denied identity and a controlled nested operation.
