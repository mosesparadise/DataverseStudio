# Dataverse Studio · Phase 6 internal release notes

**G6 HOLD · Synthetic rehearsal only.** G1–G5 remain open. The [decision](decision.json) enables no directories, environments or cohorts. No one has signed off on live release. There was no deployment, change to customer access or pilot enrollment.

## What changed

- The [current candidate](candidate.json) freezes 86 inputs at `5a365c3`. The reader supports expansion, line wrapping, text search, issue and frame navigation, and a structured exception summary. Only the [synthetic preview](../../../tools/preview/README.md) supplies readable examples. No hosted access rules changed.
- The original [T25](t25.md) rehearsal covered 84 inputs from `288fabd`, the requirement matrix, defect review, isolated HTTPS slot, packaged client, default-off switches and anonymous denials. Its slot results are historical.
- [T26](t26.md) rehearses replacement of both application and proxy with a distinct historical build. The test checks TLS continuity, disabled reads, access denial, invalidation of sessions and cursors, and isolation of private views. The Phase 4 image is a fixture. No approved predecessor exists.
- [T27](t27.md) adds an offline review of eight fictional support cycles across four independent exercises. One rotation pauses for slow and throttled reads. Another stops for an incorrect report population. The simulated thresholds remain provisional.
- [T28](runbook.md) documents triage, withdrawal, recovery and shift handover. The [fictional roster](schedule.json) covers 7–9 December 2026 UTC with an exercise review on 10 December 2026 at 10:00 UTC. Actual on-call assignments and review scheduling are pending.

## Support impact

Keep trace reads, saved views, sharing, bookmarks and Analytics disabled. Raw reveal and payload export remain unavailable. A replacement invalidates sessions and read handles, discards process-local private views and requires a fresh connection. Hosted caller inference remains disabled pending timing verification.

The [14 blocking items](defects.json) include missing live evidence, policy decisions and one C06 discrepancy. Masking withholds the quantities and literal exception shown in v4. Keep the mask in place while Product and Security review it.

Use the [operator runbook](runbook.md#stop-and-contain) for incidents. Without an approved recovery target, isolate ingress and leave the service stopped. See the [Phase 6 review](README.md) for evidence and the decisions required before any expansion.
