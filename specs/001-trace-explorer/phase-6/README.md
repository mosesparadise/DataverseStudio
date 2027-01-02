# Phase 6 · Staged release and support

**G6 HOLD · Synthetic rehearsal only.** The [decision](decision.json) keeps the refreshed [synthetic candidate](candidate.json) at `5f09af9` on hold. Historical slot and rollback results apply to the earlier rehearsal. No directories, environments, cohorts or features are approved to go live. All four owner decisions remain pending. G1, G2, G3, G4 and G5 remain open. Backlog acceptance and Linear completion cover only the engineering rehearsals.

Read the [internal release notes](release-notes.md) and [operator runbook](runbook.md). If an unapproved service is encountered, isolate ingress and keep the service stopped. The historical image is only a test fixture.

## Evidence for the service owner

| Work | Synthetic result | Live decision still needed |
| --- | --- | --- |
| [T25 · Candidate](t25.md) | Frozen 93 inputs. [Matrix](matrix.json) covers 16 requirements, including all P0 and P1. Of 32 scenarios, 25 have synthetic coverage, 6 are partial and 1 is a reference. | Resolve [14 blockers](defects.json), including the C06 difference between v4 literal text and hosted masking. Keep masking enabled. |
| [T26 · Rollback](t26.md) | Tested two distinct images, HTTPS, stale sessions, cursors, private state and seven historical test-host cases. | Verify a protected release digest and settings pair with real permitted and denied operators. No approved predecessor exists. |
| [T27 · Staging](t27.md) | Orchid qualified for mock review. Harbour paused for consecutive slow and throttle breaches. Linden received zero reads. A separate population incident stopped immediately. | Agree G4 limits and pilot baseline. Require actual evidence from one full support cycle before each expansion. |
| T28 · Decision | [Hold](decision.json), [shift coverage](schedule.json), support guidance and a scheduled exercise review. H11 and H16 remain partial. | Establish live support, confirmed response routes and a review time. Each owner must record an independent decision. |

The single fixture directory contains the sandbox aliases `sales-uat` and `service-qa`. Directory consent, isolation and connection verification remain pending. No invitations, actual assignments or appointments were made. The rehearsal uses a fictional clock, including the review on 10 December 2026 at 10:00 UTC.

## Inspect or reproduce the packet

The [VPS verification workflow](../../../.github/workflows/vps-smoke.yml) builds both images, checks the isolated slot and historical service, and attaches a 14-day `isolated-slot` artifact to the tested revision. On pull requests this can be GitHub's merge test commit. Use the run for the final commit on main when reviewing the result. Check all workflows independently. The packet records only the checks performed in its job.

1. Check the archive digest against the workflow record. Extract to an empty directory. Run `sha256sum -c SHA256SUMS` there and read `REVIEW.md`.
2. Inspect `release.json`, `slot.json` and `rollback.json` for the shared checkout and runtime fingerprint, distinct local image IDs, previous source and restore result. Local image IDs cannot substitute for an approved registry digest.
3. Open `rollout.html` locally. Select each exercise, inspect shift denominators and expand the pilot failures. Compare [the original fictional handoffs](../phase-4/rehearsal.json). Signed live records belong in the restricted evidence system.
4. Archive required evidence in the approved store before workflow retention expires. Preserve the source revision, digest, workflow references and settings revision. Checksums detect changed files and confer no approval.

For an offline **source-only** copy, run the following in a clean Git checkout using Python 3.12. No Docker or tenant configuration is read. This copy omits workflow and image receipts. Use the [candidate replay](t25.md#rebuild-and-repeat) and [rollback drill](t26.md#two-distinct-images) for runtime checks.

```sh
set -eu
cd specs/001-trace-explorer/phase-6
python3 -B -m unittest discover
out="$(mktemp -d)/review"
python3 -B release.py --out "$out"
(cd "$out" && sha256sum -c SHA256SUMS)
printf '%s\n' "$out/REVIEW.md"
```

## Before reconsidering release

Resolve the ledger by gate and repeat the affected acceptance scenarios. For each directory, record independent consent and isolation evidence. Recheck every added destination. Attach the protected [gate record](../gate-record.md), real failure and incident review, support acknowledgements, coverage, post-release meeting and recovery evidence to the immutable build. Product, Security, Environment and Operations must specify exact authorized scope, restrictions and decision. Record a new live decision separately. This rehearsal cannot authorize deployment.
