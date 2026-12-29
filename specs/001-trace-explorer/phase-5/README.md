# Phase 5 · Authorized workspace and analytics

**Synthetic engineering review.** The owner authorized implementation from Phase 4 commit `560c668` while provisioning is pending. The work items in the backlog record engineering acceptance for that scope only. [Gate decisions](../gate-record.md) remain separate. No pilot, production access, live trace export or release approval is implied.

| Task and review | Requirement and scenarios | Deployment switch |
| --- | --- | --- |
| [T21 · Private search templates](t21.md) | FND-02 · H12 | `STUDIO_ENABLE_SAVED_VIEWS` |
| [T22 · Recipient authorization matrix](t22.md) | INS-02 · H13, H17 | `STUDIO_ENABLE_TRACE_LINKS` |
| [T23 · Note lifetime and comparison](t23.md) | WRK-01 · H14, H17 | `STUDIO_ENABLE_BOOKMARKS` |
| [T24 · Report reconciliation](t24.md) | REP-01 · C07, C08, C09, H15 | `STUDIO_ENABLE_ANALYTICS` |

All four switches are independent, default to false and require `STUDIO_ENABLE_TRACE_READS`. Keep that switch off on real deployments. The hosted session advertises enabled capabilities only within an active connection. Withdrawing one clears the workspace on revalidation. Feature visibility does not grant data access. [Deployment settings](../../../deploy/vps/settings.env.example) map to the [host configuration](../../../hosted/Studio.Web/Deployment.cs).

## Repeat offline checks

Use the [hosted toolchain](../../../hosted/README.md). No identity, customer record or external Dataverse configuration is needed. Run these commands at the repository root with the contract dependencies and Playwright Chromium installed.

```sh
python3 specs/001-trace-explorer/check_traceability.py
python3 specs/001-trace-explorer/contracts/validate_contract.py
python3 specs/001-trace-explorer/phase-2/reference.py
python3 specs/001-trace-explorer/phase-5/reference.py
dotnet restore hosted/Studio.slnx --locked-mode
dotnet test hosted/Studio.slnx -c Release --no-restore
dotnet format hosted/Studio.slnx --verify-no-changes --no-restore
(cd hosted/client && npm ci --ignore-scripts && npm test && npm run build && npm run browser)
```

Also replay the [v4 baseline](../baseline.md) and [P0 qualification checks](../phase-4/README.md#repeat-the-checks). The browser tests run the built client against synthetic same-origin responses. The API tests inject an independent synthetic transport. Neither verifies the real identity provider, VPS or sandbox.

## Synthetic regression replay

T24 passed 472 .NET tests, 101 client tests, 95 browser cases, both independent references, contract and traceability checks, and the locked v4 replay. The 100-warm-run H10 regression measured P95 of 252.9 ms for search, 681.0 ms for correlation, 30.4 ms for selection and 51.2 ms for view changes. This measures the existing P0 workload against simulated responses with optional features off. These times do not characterize a VPS, Dataverse, a customer network or an Analytics workload.

## Open decisions

| Gate | Evidence still required |
| --- | --- |
| G1 · Open | Approved external Linux VPS, Entra, two sandboxes, permitted and denied identities, isolation and recovery checks. |
| G2 · Open | Compare live trace retrieval, paging and exception classification to independent reads. |
| G3 · Open | Review correlation, clock precision, masking, the C06 decision and inspection evidence. |
| G4 · Open | Confirm P0 controls, live timing, accessibility, incident ownership, pilot entry and actual pilot outcomes. |
| G5 · Pending | Product and Privacy must approve saved criteria storage, lifetime, deletion, link aliases and note policy. Product, Security and QA must accept cross-user denials, retention, report reconciliation and regression evidence after G4. |

To disable a feature, restore its false setting and replace the service with the reviewed image and configuration. Restart discards private views, sessions and cursors. Use the [emergency procedure](../phase-4/t19.md#emergency-procedure) for a broader stop. Phase 6 requires G5 approval.
