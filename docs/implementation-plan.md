# Dataverse Studio v4 implementation plan

**Trace Explorer delivery roadmap**

Use specification-driven development (SDD) to turn the v4 reference into a read-only hosted product. First prove that an approved user can investigate a single correlation safely. Then pilot that path with support engineers before enabling sharing, reusable searches and reporting for a wider audience.

**[G0 passed](../specs/001-trace-explorer/phase-0/README.md#decision-log) on 2026-12-29.** Phase 1 engineering is merged. The project owner authorized Phases 2 and 3 against synthetic data while provisioning is pending. The deployment target is an [external Linux VPS](../specs/001-trace-explorer/phase-1/hosting.md). Sandbox provisioning and G1 verification remain open.

### Planning sequence

The 15 weeks below are a planning scenario. The team advances on evidence. A delayed sandbox, unmet access control or unreliable measurement moves the dependent milestone. Week 1 begins when the product owner assigns the team and an environment owner.

| Phase | Planning window | Outcome to demonstrate | Decision |
| --- | --- | --- | --- |
| 0 | Week 1 | Reproduce v4 and agree on the behavior to preserve. | G0 reference accepted |
| 1 | Weeks 2–3 | Verify identity, switch environments and deny unsafe reads. | G1 connection approved |
| 2 | Weeks 4–5 | Find one row, expand its correlation and recover from interruptions. | G2 retrieval reconciled |
| 3 | Weeks 6–7 | Follow a request in the hosted workspace and read protected detail. | G3 investigation accepted |
| 4 | Weeks 8–10 | Qualify the build, then measure controlled pilot outcomes. | G4 pilot accepted |
| 5 | Weeks 11–13 | Reopen, share, compare and report within authorized scope. | G5 release scope complete |
| 6 | Weeks 14–15 | Rehearse rollback and expand to approved users in stages. | G6 release decision |

### Planning assumptions

Assume two client engineers, two service or platform engineers and one test engineer, with part-time product, design, security, operations and Dataverse administration support. Parallel work depends on availability. Reestimate after G0 and after the first real sandbox checks at G1.

The pilot requires all 11 P0 requirements. General release adds four P1 requirements. LAB-01 protects the local reference. Keep raw reveal, live export, write operations and telemetry collection outside the release unless a separate specification is approved.

## 1. How specification driven development works

Each change starts with one behavior a user can observe. The specification records the outcome and its boundaries. A design decision records how the team will implement it. Tests provide the evidence. This workflow is independent of a particular framework or code generator.

| Stage | Required artifact or action | Decision owner |
| --- | --- | --- |
| Specify | Link the PRD ID to a user story. State scope, inputs, outputs, denied behavior, exclusions and measurable acceptance. | Product and support |
| Clarify | Resolve ambiguous examples. Record assumptions, unanswered questions and the owner of each decision. | Product and technical lead |
| Design | Define the data and API contracts, trust boundary, UI states, test data, dependencies and rollback method. | Engineering and security |
| Plan tasks | Split the smallest usable journey into work items. Assign a role and link tests, fixtures and requirement IDs. | Delivery lead |
| Test first | Add one successful and one adverse case. Record the failure on the target implementation or a characterization pass on unchanged v4 behavior. | Test engineer |
| Implement | Deliver the end-to-end path behind an appropriate feature switch. Run relevant domain, API and browser tests. | Feature engineer |
| Verify | Reconcile the build against each example. Add required sandbox, accessibility and operational evidence. | Independent reviewer |
| Release | Record the build, result, outstanding risks, approval and fallback. Close the requirement only after its gate passes. | Named gate owner |

### Change control

Keep the product rule, example, contract, code delta and regression test in one review. A changed outcome needs an amended specification first. For a behavior-preserving refactor, replay the existing tests and show equivalence. Record a superseding decision for an incompatible contract and state how to retire old cursors or saved views.

Use Draft, Ready, In progress, In verification, Accepted and Blocked as work states. A blocked item needs an owner, next action and review date. Passing reference tests alone cannot move a hosted requirement to Accepted.

## 2. Delivery records and responsibilities

The repository keeps product intent in `docs/product-requirements.md`, architecture in `docs/technical-design.md` and the work sequence in `docs/implementation-plan.md`. Use `specs/001-trace-explorer` for the specification, examples, backlog, verification ledger and reusable templates. The v4 application remains the reference until a candidate proves parity.

### Evidence to retain

| Item | Minimum reviewable content |
| --- | --- |
| Specification | Story, requirement ID, priorities, allowed scope, success and failure examples, invariants and exclusions. |
| Technical decision | Options, chosen boundary, data fields, status codes, alternatives, test strategy and rollback. |
| Task and test | Work ID, lead, prerequisite, scenario ID, test layer and expected observable result. Link each pull request to its work ID. |
| Verification record | Candidate build, date, environment alias, dataset version, run ID, expected and actual results, reviewer and residual risks. |
| Gate record | Required evidence, decision, responsible owner, restrictions, stop conditions and rollback contact. Keep identifiers and raw details out of shared attachments. |

### Review responsibilities

Product resolves behavioral ambiguity. Support supplies reproducible investigations and judges handoff quality. Client and service engineers agree on contract fixtures before separate implementation. The test engineer independently verifies both positive and adverse examples.

The environment owner handles registrations, licensing, consent, approved origins and test identities. Security owns the field policy, masking corpus and disclosure review. Operations owns health thresholds, alert routing and rollback. Nominate a person for each responsibility at kickoff.

### Readiness and completion

A task is Ready when its required decisions, fixtures, dependencies, denied case and owner are recorded. It is complete when the reviewed implementation, automated checks, required manual evidence, documentation and rollback instructions agree. Reopen the task if later evidence contradicts its acceptance result.

## 3. Phase 0 baseline and specifications

**Week 1 · G0 · LAB-01 and all product identifiers**

**Entry.** A product owner, engineering lead and environment owner are available. The v4 source and example package can be reproduced without organizational credentials. Preserve the original engine and label current gaps before anyone rewrites a component.

| Work item | Deliverable and acceptance |
| --- | --- |
| T01 · QA | Rebuild the standalone file in a clean copy. Record file hashes and rerun client, server, offline and simulated connection checks. Investigate any divergence. |
| T02 · Product | Confirm the 16 requirement identifiers and acceptance examples with support. Mark each as demonstrated, partially demonstrated or proposed. Flag access and evidence gaps. |
| T03 · Engineering | Record decisions on hosted architecture, session scope, captured fields, inference defaults and read limits. Agree on the first API contract and fixture format. |
| T04 · Platform | Request two approved sandboxes, two permitted identities, a denied identity and a known nested operation. Book reviewers and pilot slots. Prepare CI and isolated test configuration. |

### Reproduction procedure

From `v4` run the build in a disposable copy. Run the following checks with the dependencies described in the v4 guide. Stop any local development server before the simulated browser check.

```sh
node build.mjs
node --test tests/*.js
python3 tests/offline-ui.py
cd server
npm ci
npm test
npm run smoke
```

The final browser step requires the optional Node Playwright setup documented in `v4/server/README.md`. Preserve test names and failure output. The reference run passed 25 domain tests, 15 adapter tests, seven offline browser tests and a separate walkthrough using 66 simulated reads.

**Exit G0.** Product and engineering sign the baseline and prioritize the gaps. The traceability check must find every requirement, task and acceptance example. Sandbox requests can remain pending, but G1 requires actual access. Until G0 approval, keep work limited to isolated fixtures and contracts. After approval, implement Phase 1 against controlled test inputs while access is arranged. Reserve all live checks for approved environments.

## 4. Phase 1 verified connections and access

**Weeks 2 to 3 · G1 · ENV-01, ENV-02 and SEC-01**

**Entry.** G0 accepted. Before live testing, the environment owner provides approved organization IDs, Entra registrations, secret references and permitted test identities. Use independent browser profiles for simultaneous principals. Keep the local service private.

| Work item | Deliverable and acceptance |
| --- | --- |
| T05 · Platform | Establish HTTPS hosting, isolated deployment settings, managed credentials and a user-filtered catalog. Reject an unapproved host, duplicate key or missing credential. |
| T06 · Service | Implement delegated code flow, account selection and profile verification. Match tenant, Dataverse organization and user. Test a successful empty trace read and denied optional settings. |
| T07 · Client | Implement connection states and the visible account, environment and production label. Cancel and clear results, notes, worker memory and pending detail on switch. Reject stale generations on client and server. |
| T08 · Security | Specify and enforce summary, masked detail and optional privileged capabilities. Keep reveal disabled. Test direct requests from denied roles. Reject diagnostic bodies in logs or summaries. |

### Verification sequence

1. Connect to sandbox A as the permitted reader. Compare the verified organization with the administrator’s record. Repeat for B. Attempt an invalid organization mapping and a denied identity. Neither may return a trace row.
2. Delay A’s response and switch to B using a fixture with reused row and correlation IDs. Test a second tab, Back, sign-out, cancellation and a replacement account in A. No old text, cursor or selection may reappear.
3. Withhold settings permission and confirm the viewer remains usable with Unknown coverage. Remove trace access and verify the next denied read clears the session. Test independent tenant consent before adding another directory.

**Exit G1.** The environment owner and security reviewer sign the identity matrix, denial results and sanitized network evidence. Any misrouted record blocks the gate. Disable the affected profile, revoke sessions and retest all identity transitions before continuing.

## 5. Phase 2 search and complete correlation reads

**Weeks 4 to 5 · G2 · FND-01, TRC-01 and NFR-02**

**Synthetic engineering entry.** The project owner authorized T09–T12 with two [frozen synthetic datasets](../hosted/Studio.Web.Tests/Fixtures/README.md) while provisioning is pending. Use synthetic identities, local transports and an independent comparison query. This exception leaves G1 open and does not approve a live deployment, live data access or G2.

**Live verification entry.** Require G1, the approved summary projection, two stable test datasets and an independent authorized query for comparison. The test engineer fixes the reference interval and records how late arrivals or expired rows will be reconciled.

| Work item | Deliverable and acceptance |
| --- | --- |
| T09 · Service | Build typed interval and identifier queries, validated predicates and deterministic ordering. Reject mixed ID types and malformed values. Verify the start is inclusive and the end exclusive. |
| T10 · Service | Separate summary and exception-ID projections. Add scoped continuation handles, cancellation, bounded retry, progress and resume. Preserve true, false and unknown exception evidence. |
| T11 · Client | Bind filters to one execution. Preserve original hit IDs, selection and scroll. Expand by organization and correlation without the search predicates. Keep invalid correlations isolated. |
| T12 · QA | Compare distinct row IDs against the independent query. Exercise repeated pages, incomplete exception evidence, an expired cursor, long throttling, a late row and a missing linked hit. |

### Acceptance examples

Search for a trace in a child request inside the last hour. Its caller started earlier. The bounded search retains one match and the expansion includes the older related operation. Two unrelated correlations with the same request ID remain separate investigations.

Interrupt a read before the parent arrives. Retain the selected hit, mark the read partial and draw no inferred link. Resume with an overlapping page and verify every row appears once. Change identity and verify the old cursor fails. An expired cursor requires an explicit fresh read.

For a 120-second retry instruction, display the delay and allow cancellation. Never start a busy retry loop. If only exception classification fails, preserve the authorized rows and mark unmatched evidence unknown.

**Exit G2.** Engineering and QA approve the API contract, complete and partial ID comparisons, failure logs and cancellation results. Investigate every unexplained mismatch. Disable continuation and return to a labeled bounded read for diagnosis if needed. Resume remains a pilot requirement.

## 6. Phase 3 correlation and protected inspection

**Weeks 6 to 7 · G3 · TRC-02, UX-01 and INS-01**

**Synthetic engineering entry.** The project owner authorized T13–T16 against synthetic fixtures while provisioning is pending. G1 and G2 remain open. This exception does not authorize tenant data, live deployment or release approval.

**Live entry.** Require G2 and stable summary and detail contracts. Use the v4 engine as the expected behavior for grouping and timing. Keep live inference disabled unless that organization has a separately verified timing bound.

| Work item | Deliverable and acceptance |
| --- | --- |
| T13 · Domain | Wrap the engine in a worker. Validate scope, normalize GUIDs, preserve row identity and reject conflicting contexts or cycles. Compare normalized outputs with reference fixtures in multiple input orders. |
| T14 · Client | Implement split results, waterfall, operation tree, sortable executions, zoom, fit, focus, responsive panes and keyboard separators. Preserve selection, match badges and the original hit set across local changes. |
| T15 · Service | Check current role and row membership. Return only the requested masked field. Enforce size limits, preserve source ordering and constructor fields, and fail closed if masking is unavailable. |
| T16 · QA | Test the selected inspector under rapid switching, permission loss, timeouts, markup, partial evidence and an expired row. Compare the order, catalog, missing-time and ambiguous examples with v4. |

### Investigation review

Support starts with ValidateAllocation. The selected allocation reports eight requested units and five available. Three exceptions are observations inside one correlation. The reviewer follows the two inferred sample links, returns to the original hit and explains why the timings cannot establish a business outcome.

Introduce an equally plausible caller, hide that competitor in the UI and check that the relationship stays unresolved. Repeat with a tied boundary, unknown mode, a missing request ID, partial retrieval and an asynchronous row. Each state needs a visible explanation.

**Exit G3.** Product, QA and security review the graph comparison, protected response samples and interaction recording. No unsupported edge, unmasked field or stale selection is acceptable. If a regression appears, disable inference, preserve identifier grouping and rerun the relevant examples before pilot qualification.

## 7. Phase 4 qualification and controlled pilot

**Weeks 8 to 10 · G4 · NFR-01, OPS-01 and all P0 requirements**

**Synthetic engineering entry.** The project owner authorized T17–T20 on synthetic datasets while provisioning is pending. Start from Phase 3 commit `272b171`. Identify each measured client build, record changes and rerun affected checks. G1, G2 and G3 remain open. Rehearse the study using fictional attempts. No real participants, tenant data or production operations are authorized by this exception.

**Live entry.** G3 must pass. Freeze a candidate build. Week 8 is reserved for technical qualification. Invite pilot users only after the product owner, security reviewer and service owner record a pass for all P0 controls. Allow weeks 9 and 10 for supervised cases and remediation.

| Work item | Deliverable and acceptance |
| --- | --- |
| T17 · QA | Measure at least 100 warm runs per task. Target P95 of 3 s for 250 rows, 5 s for an interactive 1,000-row graph and 200 ms for local selection. Report throttled runs, failures and cold starts separately. |
| T18 · Design | Test keyboard-only access, screen reader announcements, contrast, 200 percent zoom and narrow layouts. Verify a textual equivalent for every bar and warning. Review against WCAG 2.2 AA. |
| T19 · Operations | Exercise alert delivery, redacted logs, feature shutdown, rollback and session revocation. Confirm owners, access to audit data, retention and the incident contact. |
| T20 · Support | Run equivalent baseline and Studio cases in alternating order. Record time to written handoff, accuracy, failed attempts, uncertainty explanations and incidents. Remove diagnostic bodies from the scorecard. |

### Pilot scorecard

Use at least ten scored attempts per tool with comparable cases. Include nested failure, missing parent, ambiguous timing and exception-only capture. Measure paired successful attempts from first clue to handoff. Report medians, the number of paired completions and every failure. Do not count a failed attempt as a fast result.

Require at least 90 percent uncoached Studio completion and at least 90 percent correct uncertainty explanations (9 of 10 for each), a median handoff time reduction of at least 30 percent and zero unauthorized disclosures. Calculate the reduction as the difference in medians divided by the baseline median. If the baseline is invalid or insufficient, repeat the study.

**Exit G4.** Support and product accept the scorecard, security accepts the incident review, and operations accepts the runbook. A failed P0 control closes pilot access until the fix is verified. If usability misses target, revise the relevant example and repeat the affected cases before widening access.

## 8. Phase 5 authorized workspace and analytics

**Weeks 11 to 13 · G5 · FND-02, INS-02, WRK-01 and REP-01**

**Synthetic engineering entry.** The project owner authorized T21–T24 using synthetic fixtures and tests on Phase 4 build `560c668` while provisioning is pending. G1, G2, G3 and G4 stay open. Rehearsal settings and automated checks do not confer live approval.

**Live entry.** Require G4 approval. Product and Privacy must approve the storage, scope, deletion and lifetime of personal criteria, the alias format for links and the policy for session notes. Keep live payload export disabled. Build the four features behind independent switches that default to off.

| Work item | Deliverable and acceptance |
| --- | --- |
| T21 · Client | Deliver step and depth-range criteria, visible filters and private view management. Recalculate relative dates. Test rename, deletion, ownership and a new read after reauthentication. |
| T22 · Service | Resolve links with the recipient’s current access. Validate destination, row and group. Test an isolated row, switched account, tampered membership, deleted record and expired session. |
| T23 · Client | Deliver tab-scoped bookmarks, notes and same-scope comparison. Re-read on open. Mark partial comparison sides and unavailable differences. Purge notes on sign-out, reload or switch. |
| T24 · Data | Deliver 16-bucket trends, report scope, last refresh, sample size, exception uncertainty, nearest-rank percentiles and return navigation. Reconcile all measures with a fixed independent dataset. |

### Acceptance examples

A developer opens a colleague’s link. The server checks the developer’s own membership and capabilities. A mismatch or expired record leaves the inspector empty. A pending old-account response must never fill it. A saved last-hour view refreshes its window and returns only its owner’s authorized rows.

Use 24 catalog durations. P95 is the 23rd ordered value, 82 ms. The drill-down displays 25 related executions with 24 matches. Remove five valid samples and confirm P95 disappears. Mark retrieval partial and confirm the median also disappears. A single correlation in two trend buckets still counts once in the period total.

**Exit G5.** Product, security and QA approve cross-user denials, retention results and the reconciled report. Replay all P0 tests. If an optional feature fails, switch it off and keep access at the preceding approved scope. General release still requires all four P1 requirements or a formally revised scope.

## 9. Phase 6 staged release and support

**Weeks 14 to 15 · G6 · All P0 and P1 requirements**

**Synthetic engineering entry.** The project owner authorized a rehearsal of T25–T28 from Phase 5 build `288fabd` using isolated fixtures. G1, G2, G3, G4 and G5 stay open. Backlog acceptance in this phase applies only to the rehearsal. Do not serve real traffic, invite users, assign real responders or treat simulated results as approval.

**Live entry.** G5 passed. Freeze the client, API, configuration schema and feature flags as one candidate. Record the previous deployable release and cursor compatibility. The deployment slot in T25 is an isolated staging instance of the candidate container on the VPS. Never use the unmasked local connector as a production fallback.

| Work item | Deliverable and acceptance |
| --- | --- |
| T25 · QA | Rebuild from a clean checkout. Replay the full requirement matrix, smoke test the deployment slot and review every open defect against its acceptance criterion. |
| T26 · Operations | Rehearse rollback in staging. Invalidate incompatible sessions and cursors. Verify saved view schema compatibility or isolate the store. Recheck identity and a known trace on the restored build. |
| T27 · Product | Start with a named support cohort and approved environments. Observe one full support cycle before each expansion. Review incidents, denials, latency, throttling and incomplete reads against the pilot baseline. |
| T28 · Service owner | Record approval or hold, publish the internal runbook and release notes, assign on-call coverage and schedule a post-release review. Keep the decision and evidence with the build. |

### Stop and recovery rules

Stop immediately for disclosure, a tenant or organization mismatch, an unsupported caller shown as fact or an incorrect report population. Freeze expansion for a repeated latency breach, sustained throttling or partial reads above the threshold agreed at G4. Track both counts and denominators.

1. Restrict the affected route or profile and revoke exposed sessions. Keep only approved incident evidence.
2. Restore the prior compatible version. If there is no previous approved build, disable the service. Verify recovery with an allowed and a denied principal.
3. Record the incident against the relevant specification. Add the failing regression case, repair the implementation and repeat the affected gates.

**Exit G6.** Product, security, environment and operations owners record the rollout scope and decision. Every enabled directory must have its own consent and isolation evidence. Any newly approved destination repeats connection checks before use.

## 10. Worked specification for correlation expansion

**Specification TRC-01 and TRC-02 · Work T11, T13 and T16**

A support engineer searches Contoso UAT for ValidateAllocation. The qualifying record is the depth-three allocation. The investigation must retain that row while revealing other messages, tables and plug-ins in its correlation. The search population must remain unchanged.

### Reference inputs

The four synthetic row IDs below are shorthand for the fixture IDs. All rows share one organization and correlation, use synchronous mode and have a calibrated uncertainty of 1 ms each. R1 covers two peers. The numbers are offsets in milliseconds.

| ID | Request and depth | Execution and observed interval |
| --- | --- | --- |
| A | R1 at depth 1 | ValidateOrder, Create salesorder, 0 to 20 ms |
| B | R1 at depth 1 | ReserveStock, Create salesorder, 25 to 225 ms |
| C | R2 at depth 2 | RecalculateAvailability, Update new_stock, 55 to 195 ms |
| D | R3 at depth 3 | ValidateAllocation, Create new_allocation, 100 to 130 ms |

### Accepted examples for implementation review

| Given | When | Then |
| --- | --- | --- |
| D is the sole search hit | All pages arrive | Show A to D, select D and mark B to C and C to D inferred. Keep one search match. |
| A second valid depth-two candidate encloses D | One candidate is hidden in the UI | List both alternatives. No chosen parent appears. |
| The child starts exactly 2 ms after the only candidate | Both uncertainties are 1 ms | A tie at the tolerance boundary prevents inference. |
| The page containing B is missing | The user cancels | Mark partial, keep D and suppress all timing-based edges. |
| Another organization reuses the GUIDs | The account switches | Clear the original graph and fetch only the new scope. |

**Verification.** Assert stable IDs, reasons, directions and counts in engine tests. Repeat with reversed inputs and duplicate pages. Use a browser test for the hit, keyboard navigation and inspector. Compare retained live row IDs with a separate authorized read. No timing-based live edge is expected before calibration.

## 11. Traceability and acceptance evidence

Use the gate below to locate the first review of each requirement. All applicable earlier checks run again at release. A test in the current package supplies reference evidence. Hosted acceptance requires the candidate build and the evidence listed here.

| Requirement group | Reference behavior | Hosted evidence for sign off |
| --- | --- | --- |
| LAB-01 · G0 | Offline import, duplicate handling, partial marker and safe plain text. | Retain a network-blocked test and exclude file routes from the pilot. |
| ENV-01 and ENV-02 · G1 | Simulated sign-in, account and tenant switches, stale-tab clearing. | Real two-sandbox comparison, denied user, cancelled switch and no late disclosure. |
| SEC-01 · G1 | Delegated checks, summary projection and unmasked local detail. | Role matrix, masked field samples, revocation and no content in logs. Repeat at G3. |
| FND-01 · G2 | ID and time queries plus local predicates. | Same-row predicate and UTC boundary tests against an independent read. |
| TRC-01 and NFR-02 · G2 | Correlation expansion, partial warnings and retained hits. | Reconciled IDs, interrupted reads, duplicate pages, resume and expired cursor. |
| TRC-02 · G3 | Engine and graph tests for timing, ambiguity and cycles. | Equivalent worker results. Withhold inference for unverified sources. |
| INS-01 and UX-01 · G3 | Keyboard controls, responsive panes and inspector selection. | No stale detail, protected fields and retained identity across all views. |
| NFR-01 and OPS-01 · G4 | Functional browser checks and bounded adapter reads. | Accessibility review, timed runs, incident drill and pilot scorecard. |
| FND-02 and INS-02 · G5 | Sample filters and simulated deep links. | Private views, recipient authorization and no substitute selection. |
| WRK-01 and REP-01 · G5 | Tab notes, comparisons and the 24-row catalog pivot. | Retention review, scope isolation and independently reconciled statistics. |

At G6 attach the release decision, rollback exercise and health review. The CSV backlog relates every task to its owner, dependencies and acceptance example. The scenario files document expected outcomes. They require executable tests or recorded manual evidence before acceptance.

## 12. Critical dependencies and open decisions

The critical path runs from identity verification through query reconciliation, protected inspection and pilot approval. In parallel, client engineers can build against approved synthetic contracts, QA can automate adverse examples, and operations can prepare the staging environment. These activities reduce waiting time without bypassing gates.

| Risk | Decision and mitigation | Owner and deadline |
| --- | --- | --- |
| Consent or sandbox delay | Confirm two sandboxes and a denied user. Continue fixture work while waiting. Hold real integration approval. | Environment owner by G1 |
| Several directories | Name the pilot directory and allowed profiles. Validate each added directory independently. Disable unverified entries. | Identity owner by G1 |
| Diagnostic exposure | Define the field allowlist, masking corpus and audit retention. Keep raw reveal and live export off. | Security by G1, recheck G3 |
| Incomplete or coarse data | Verify retention, timing precision and expected gaps with a controlled operation. Preserve unknowns. Leave live inference off without calibration. | Dataverse lead by G3 |
| Slow or throttled reads | Baseline service protection behavior and agree on operational pause thresholds. Reduce parallelism or query breadth when necessary. | Operations by G4 |
| Personal data in views | Decide owner scope, storage, deletion and permissible criteria. Exclude free-text trace bodies and credentials. | Product and privacy by G5 |
| Test or staffing uncertainty | Reestimate from G0 and G1 throughput. Move dates or revise scope formally. Keep safety criteria intact. | Delivery lead each gate |

### Phase 1 working session

Name the sandbox and VPS owners, confirm the first denied-access example, and arrange the [T04 access matrix](../specs/001-trace-explorer/phase-0/access-request.md). Reproduce the stock scenario and the ambiguous caller case with a support engineer. Record the difference between observed and inferred relationships.

Longer retention, external telemetry, verified distributed tracing, native desktop packaging and administrative modules require separate product decisions. Revisit them only after the pilot identifies an unmet need.
