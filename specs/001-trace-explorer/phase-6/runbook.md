# Dataverse Studio operator runbook

**G6 HOLD · Synthetic rehearsal only.** The [release decision](decision.json) keeps G1–G5 open. No live directory, organization, cohort or feature is enabled. No real on-call assignment, approval or post-release meeting has been made. There is no approved predecessor. Keep ingress restricted and the service stopped if an unapproved instance is found.

This internal guide covers OPS-01, H11 and H16 for the [frozen candidate](candidate.json). Use the [release notes](release-notes.md) for support briefings. The [VPS guide](../../../deploy/vps/README.md) describes the external Linux host. Do not deploy the fixture configuration or local v4 connector.

## Start a shift

1. Check the decision and authorized scope for the exact build in the protected change record. Compare the checkout, runtime fingerprint, image digest and settings revision. A local image ID or a passing workflow alone cannot authorize a deployment. If a build, scope or approval is missing, hold.
2. Confirm who can stop the service, who can restore it, the primary and alternate responders, the incident channel and the agreed escalation delay. Require an acknowledged test page, receiver monitoring and restricted audit access before live coverage. If coverage lapses, freeze expansion and escalate to the service owner.
3. Review the preceding handover, open incidents and [blocking items](defects.json). Check the UTC observation window, previous denominators, gaps in monitoring and changes to grants or settings. Confirm each enabled directory has independent consent and isolation evidence. Recheck any new destination before use.
4. In the exercise, run the [candidate checks](t25.md#rebuild-and-repeat), [isolated restoration](t26.md) and [synthetic support review](t27.md#replay). The exercises are independent. Never send a real page or change a user's access during rehearsal.

### Coverage and review clock

The [exercise schedule](schedule.json) covers **7–9 December 2026 UTC** with fictional operations coverage. Each support cycle consists of three consecutive eight-hour shifts. Each of the nine shifts has a fictional primary and alternate. Cover Orchid on 7 December, Harbour on 8 December and Linden on 9 December. Harbour’s pause keeps Linden blocked. The Linden responders verify that no access was granted or reads dispatched.

The next exercise review is **10 December 2026 at 10:00 UTC** and ends at 10:45 UTC. At that review, reconcile incidents, delayed responses, coverage gaps, all blocked cohorts and the retest owner for each open item. Record the next decision with the build.

The service owner must arrange actual coverage and a real post-release review separately. Record named responders, alternates, contact routes, acknowledgements and the confirmed review time in the restricted system.

## Read the signals

Collect only the [approved operational counters](../phase-4/t19.md#detection-and-evidence). Monitor HTTPS health, missing telemetry, collector exit and alert acknowledgement separately. A silent or zero-volume shift gives no evidence of a healthy cycle.

- Count all dispatched trace calls in each shift, including denied, rejected and cancelled calls. Report each outcome with its denominator. Count incidents separately. A slow call takes at least five seconds of server time and may also have any outcome. Measure end-to-end latency independently.
- Compare each shift with the applicable pilot baseline. A pooled rate can hide a bad shift. Review partial retrieval separately from a normal continuation. An access denial alone does not establish a disclosure.
- Apply the following rehearsal decisions in order. The live pilot baseline and limits still need G4 agreement. Use the [exercise evidence](t27.md#decision-rules-and-denominators) to reproduce comparisons.

| Observation | Operator action |
| --- | --- |
| Disclosure or suspected exposure, wrong directory or organization, unsupported caller shown as fact, incorrect report population, or traffic in a blocked cohort | Stop immediately. Contain the affected service and open an incident. |
| Other incident, missed pilot criterion, or denial or error rate above baseline | Pause expansion. Review the scope and cause with the incident owner. |
| More than 2% partial reads in any shift, more than 5% slow reads in two consecutive shifts, or more than 3% throttling in two consecutive shifts | Pause expansion. Compare unrounded rates and inspect each affected shift. |
| Missing shift, zero reads or missing monitoring evidence | Keep observing. Do not advance a cohort on incomplete evidence. |
| Full qualifying cycle | Submit for owner review. Keep the next cohort blocked until the required approvals and preceding cycle evidence are recorded. |

## Stop and contain

1. Freeze promotions and new access immediately. Security and Operations can stop a rollout. Notify the designated incident owner through the approved route. Escalate an unacknowledged page to the alternate and service owner using the recorded escalation delay. Involve Security for exposure and the environment owner for identity or destination errors.
2. Restrict ingress at the provider. An authorized operator on an affected host can use the following commands from `deploy/vps` after verifying the actual host, project and private settings path match the documented pilot configuration.

```sh
docker compose -p dvstudio-pilot --env-file /etc/dvstudio/pilot.env stop proxy web
docker compose -p dvstudio-pilot --env-file /etc/dvstudio/pilot.env ps --status running
```

3. Confirm neither container is running and independently check the public endpoint is unreachable. If shutdown or verification fails, maintain provider isolation and escalate to the host owner. Never assume an edited settings file stopped a running process.
4. Have the identity administrator revoke affected upstream grants and rotate exposed credentials. Withdraw affected catalog permissions. Keep trace reads and all four optional switches false in the protected settings. Server-side revocation cannot recall data already displayed or copied.
5. Preserve only authorized evidence. Record UTC detection, containment and recovery times, the affected build and scope alias, criterion, outcome totals, incident reference, owner and restricted evidence links. Keep credentials, cookies, trace IDs, queries, raw logs, diagnostic text, screenshots, personal notes and copied links out of tickets and source control. Apply the data owner's approved access, retention, deletion and legal-hold rules.

## Recovery decision

**Current decision — leave the service stopped.** The historical Phase 4 image is a test fixture. No live rollback target has been approved. The following checks apply to an isolated rehearsal or a future authorized recovery.

- Require a trusted image digest and compatible settings pair. Preserve current denials and credential rotation. Keep ingress restricted. Follow the [emergency procedure](../phase-4/t19.md#emergency-procedure) and [two-image rehearsal](t26.md#two-distinct-images) to replace both containers and verify the running image, mounted configuration, HTTPS, assets and alert receiver.
- Expect a healthy endpoint to return 200, anonymous session and trace requests to return 401 with no-store, and disabled trace reads to remain disabled. Verify the previous session is invalid, stale generations and read handles fail, and incompatible cursors expire. Never copy the old view store, process keys or delegated tokens. Reconnect with fresh authorization.
- In the authorized test scope, repeat permitted and denied identity checks, including an account switch with a late response. Verify one known search match and its expected correlation against an independent read. The synthetic stock case has one allocation match and four related executions. The isolated container checks are anonymous. Synthetic identity tests run in a separate test host.
- On any mismatch, stop again and keep ingress restricted. Link the regression to its specification and repeat affected gates. Security reviews the incident and the service owner records restoration authority. Require the relevant gate approvals before enabling reads, reopening ingress or adding users.

## Hand over the shift

Record the UTC boundaries, responder and alternate, build and settings references, actual scope, flags, health counts and denominators, unresolved alerts, containment state and the next owner and action. Include the next review time and obtain acknowledgement from the incoming responder. Escalate a missing handover to the service owner. Keep the [gate record](../gate-record.md), decisions by Product, Security, the environment owner and Operations, and the protected evidence references together for each build.
