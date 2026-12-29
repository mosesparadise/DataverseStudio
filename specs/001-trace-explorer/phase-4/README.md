# Dataverse Studio · Phase 4 review

**Engineering rehearsal only · 29 December 2026.** The [authorized scope](../../../docs/implementation-plan.md#7-phase-4-qualification-and-controlled-pilot) covers synthetic verification while provisioning is pending. G1, G2 and G3 are open. G4 is on hold. Hosted trace reads default to disabled. No pilot access or production change is authorized.

| Work item | Evidence | Still needed |
| --- | --- | --- |
| [T17 · H10 · NFR-01](t17.md) | Hosted browser timings, percentile tests and bounded rendering | Representative sandbox and network baselines |
| [T18 · H08 · NFR-01, UX-01](t18.md) | Keyboard journey, contrast, narrow reflow, native 200% zoom, six axe scans and Linux accessibility events | Human screen reader evaluation and design sign-off |
| [T19 · H11 · OPS-01, SEC-01](t19.md) | Redacted events, local acknowledgements, cancellation, stale-session rejection and isolated image rollback | Named on-call contact, approved audit access and retention, verified paging and recovery on the VPS |
| [T20 · H16 · OPS-01, UX-01](t20.md) | 12 matched case pairs and independently tested scorecard | Approved current-tool baseline, participants, real measurements, incident review and signatures |

Backlog acceptance for T17–T20 refers to these synthetic deliverables. It cannot pass a gate. The hosted candidate is `a789caf`. T20 adds tests and documentation and does not change the runtime. The sample profiles are Contoso UAT and Wingtip QA. Tests exercise investigator, masked-reader and denied permissions. The fictional pilot cards use separate aliases and a decoy organization.

## Browser evidence

All values below are observed P95 milliseconds. Each column uses 100 warm runs per interaction in Chromium 156.0.8078.79 on Linux, with loopback synthetic HTTP responses. Each run set also includes a separate cold observation per interaction. There were zero unexpected failures and zero throttles in the measured series. Each set separately injected one 503 and one 429 to check reporting. The [method](t17.md#method-and-limits) excludes sign-in and does not predict sandbox latency.

| Interaction | Budget | [T17 · da132fa](samples.csv) | [T18 · 3049f89](t18-samples.csv) | [T19 · a789caf](t19-samples.csv) |
| --- | ---: | ---: | ---: | ---: |
| Search and classify 250 rows | 3,000 | 180.5 | 229.1 | 238.8 |
| Interactive 1,000-row investigation | 5,000 | 498.0 | 586.8 | 585.1 |
| Local selection | 200 | 29.9 | 32.6 | 28.3 |
| Switch to Executions | 200 | 41.9 | 55.2 | 60.4 |

The last bundle was `index-Ch3817vW.js` with `analysis.worker-ldqARPMI.js`. Its cold times were 357.8, 598.3, 28.1 and 67.7 ms respectively. [Independent checks](test_measurements.py) verify the series, sample counts, controls and nearest-rank percentiles. Retest on a frozen live candidate. The hosted reader pauses for confirmation at 2,000 source rows or 24 source pages with continuation and caps work at 10,000 rows or 120 pages. Operations must set live load and service protection pause thresholds from authorized measurements.

## Gate record

This is the engineering status for this build. It does not replace the [signed record](../gate-record.md). No reviewer or on-call assignment has been presumed. The next review follows provisioning and completion of the outstanding evidence.

| Decision | Status | Responsible reviewers and evidence |
| --- | --- | --- |
| [G1 · Identity and environment isolation](../phase-1/README.md) | Open | Environment owner and Security verify the external VPS, Entra, two sandboxes and permitted and denied identities. |
| [G2 · Trace retrieval](../phase-2/README.md) | Open | Engineering and QA reconcile reads against independent live queries after G1. |
| [G3 · Correlation and inspection](../phase-3/README.md) | Open | Product, QA and Security review v4 comparisons, clocks, masking, recording and the outstanding C06 detail decision. |
| G4 · Pilot entry | Hold | Product owner, Security and service owner verify every P0 control, real timing, accessibility, operational ownership, audit policy and the [disable procedure](t19.md#emergency-procedure). No users invited. |
| G4 · Pilot outcomes | Pending | Support and Product accept real completion, explanation and paired timing evidence. Security reviews incidents and Operations accepts the runbook. No widening of access. |

## Repeat the checks

Use Node 24, .NET 10, Python 3.12 and the [hosted development setup](../../../hosted/README.md). Run from the repository root. The performance command creates disposable results. Save those before starting another browser test.

```sh
python3 specs/001-trace-explorer/check_traceability.py
python3 specs/001-trace-explorer/phase-2/reference.py
python3 -B deploy/vps/test_alerts.py
(cd specs/001-trace-explorer/phase-4 && python3 -B -m unittest discover && python3 -B scorecard.py --check)
dotnet restore hosted/Studio.slnx --locked-mode
dotnet test hosted/Studio.slnx -c Release --no-restore
dotnet format hosted/Studio.slnx --verify-no-changes --no-restore
(cd hosted/client && npm ci --ignore-scripts && npm test && npm run build && npm run browser)
(cd hosted/client && npm run benchmark)
```

Also run the [offline contract validator](../contracts/README.md) and [isolated HTTPS smoke test](../../../deploy/vps/README.md). Keep the smoke overrides, temporary certificates and all case inputs out of real deployments.
