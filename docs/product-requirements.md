# Dataverse Studio v4 product requirements

**Trace Explorer for support teams and Dataverse developers**

Adopt the v4 workflow for the first hosted, read-only release of Dataverse Studio. An investigator should be able to find a failed operation, follow its recorded executions across plug-ins and requests, and hand a colleague the evidence without copying sensitive text into a ticket.

**[G0 approved](../specs/001-trace-explorer/phase-0/README.md#decision-log) on 2026-12-29.** Product and Engineering accepted the v4 reference, requirements, priorities and architecture for implementation on an external Linux VPS. Use v4 for design validation and controlled engineering checks in an authorized sandbox. Its local connector returns unmasked diagnostic text. A shared pilot requires server-enforced field access, masking, identity isolation and independent sandbox evidence.

**How to use this revision.** A paragraph marked “v4” describes the prototype. Numbered requirements specify the hosted product. P0 blocks pilot entry. P1 blocks general release. The implementation plan maps each identifier to a specification, test and decision owner.

### Pilot outcomes

Use these targets to assess the pilot. Establish a baseline with the team's current tools before the pilot. Give participants equivalent cases in alternating order to reduce the effect of practice.

| Outcome | Target | How to measure |
| --- | --- | --- |
| Find the failure | At least 9 of 10 attempts succeed without coaching. | Start with a class name and finish on the expected exception in the correct environment. |
| Reduce triage time | Cut median time by at least 30 percent. | Time each successful attempt through a written handoff. Report unsuccessful attempts separately. |
| Explain uncertainty | At least 9 of 10 explanations are accurate. | Ask users to explain an ambiguous caller and a missing parent in their own words. |
| Protect access | Zero unauthorized disclosures. | Exercise every denied role, environment switch and shared link in the release test set. |

A confirmed disclosure blocks rollout regardless of other scores. The product owner reviews the results with support and the environment owner.

## 1. Product scope and delivery

**Recommendation.** Deliver a responsive web application designed first for a desktop browser. The primary tasks involve scanning a timeline, comparing rows and reading long exceptions side by side. A wide display matters more to those tasks than a native installation.

A shared URL lets a support engineer hand a specific execution to another authorized user. Central deployment gives the team one release to update when Dataverse changes. It also provides a consistent place to apply environment restrictions and control which diagnostic fields users can see.

| Decision factor | Hosted web application | Installed desktop application |
| --- | --- | --- |
| Adoption | Users open an approved address and sign in. | Each device needs a supported installation and update path. |
| Collaboration | Links reopen the relevant investigation using the recipient's access. | Opening a link may require an installed handler and compatible application version. |
| Operations | The owner runs a service, monitors availability and manages sign-in. | The owner maintains packages, device compatibility and endpoint policies. |
| Private access | The service must reach the approved Dataverse environments. | A managed workstation may already have the required network route. |

Revisit the decision if an organization prohibits a hosted intermediary, requires local tooling integrations or restricts network access to managed workstations. An offline investigation would also need an approved way to capture, store and expire trace data. Installing a desktop client alone would leave that problem unsolved.

### Release boundary

Support commercial Dataverse Online through delegated, read-only access. Existing third-party plug-ins must remain inspectable without code changes or an Application Insights dependency. Approve each destination explicitly. Start with two sandboxes and allow additional directories only after their access and isolation checks pass.

Registration changes, logging changes, replay, general-purpose data editing, continuous collection and cross-organization joins are outside this release. A later Studio module can reuse the shell and connection controls under its own specification.

## 2. Users and workspace priorities

Support engineers and plug-in developers share the investigation. An environment owner decides who can connect, while a support lead uses bounded reports to identify patterns worth investigating. Studio navigation should accommodate these tasks and future modules.

### User stories

| User | Job to complete | Evidence of success |
| --- | --- | --- |
| Support engineer | Find the trace behind a failed order and give a developer a usable lead. | Open the recorded exception and share the selected row without copying sensitive text into a ticket. |
| Plug-in developer | Follow a nested update across different plug-ins and requests. | Explain the depth changes, timing and plausible callers while identifying gaps. |
| Support lead | Determine which executions merit a closer look during a reported slowdown. | Inspect the sample size and duration distribution, then open the underlying executions. |
| Environment owner | Let a team inspect test data while limiting production access. | Verify the available environments and demonstrate that an unauthorized link reveals no diagnostic content. |

### Navigation and priority

Trace Explorer is the starting page. Overview surfaces recent signals. Analytics summarizes a defined population. Investigations stores bookmarks. Trace Explorer compares two groups. Environments manages connections. Settings holds display preferences. The Scenario library guides learning in demo mode.

**Pilot scope.** Deliver verified connections, secure search, full correlation expansion, evidence review, masked inspection, accessible controls, recovery and operational monitoring. Gate unfinished features on both client and server. A disabled feature must not expose a usable API.

**General release.** Add scoped reusable searches, authorized links, bookmarks, comparison and report drill-down. Retain every pilot control. Prototype availability alone does not qualify a feature for deployment.

The product owner accepts behavior. The environment owner verifies organization and consent. Security reviews diagnostic exposure. Support evaluates the handoff, and operations owns rollback.

## 3. Environment and account selection

An engineer may reproduce a fault in a sandbox before reviewing production. Studio must make the destination unmistakable throughout both investigations. One signed-in user may have several approved connections. Every investigation uses exactly one verified organization and one account.

### ENV-01 · P0 · Choose and verify an environment

1. Show the environments available to the user with display name, organization address, environment type and connection status. Distinguish demonstration data from live data in words.
2. Let the user select an approved destination and sign in with their work account when required. Show the target tenant and production status before sign-in. Bind the verified user and organization before any search can return data.
3. Keep the environment name, production designation and active identity visible on the dashboard, search, reports and detail screens. Use text alongside any color indicator.
4. Explain an unavailable environment, incorrect organization or denied trace privilege. Offer a return to the picker. A failed connection must never silently open another destination.

### ENV-02 · P0 · Switch without carrying over data

Switching clears results, selections, search history, reports and displayed text from the previous environment. Cancel outstanding work. A late reply or the browser's Back action must never restore another environment's content under the new heading.

Opening a permitted link to a different organization identifies the destination before switching. Show the original selected execution only after verification. A rejected change leaves the user in a clearly identified safe state.

**Acceptance scenario.** Give two environments the same sample correlation ID and different trace text. Start a slow query in one and switch to the other. Only the new organization's data may appear, even after the first query finishes.


### Current connection behavior

**v4.** Demo accounts simulate access separately in each tab. The local connector supports profiles across configured Microsoft Entra directories and prompts for an account on every sign-in. Tabs in one browser profile share a live session. Switching signs out the prior connection and invalidates its reads. Two simultaneous live identities require separate browser profiles.

**Release test.** Repeat the switch between two accounts on the same destination, between two approved destinations and, where enabled, across tenants. Repeat with sign-in cancelled. Verify a stale tab, cached page and late response cannot restore the former account’s results or notes. A failed switch must leave the viewer disconnected.

## 4. Access to diagnostic data

### SEC-01 · P0 · Enforce user permissions

Studio reads through the signed-in user's Dataverse identity. The organization decides who may read Plug-in Trace Log records. Studio can further limit capabilities inside the application. A shared link, report or saved view grants no additional access.

Trace text may contain customer data, secrets or record identifiers. Begin with the minimum information needed to find a row. The following capabilities are separate policy decisions. An environment owner can grant them in different combinations.

| Capability | Permitted experience | Behavior when denied |
| --- | --- | --- |
| Investigate | Read authorized execution summaries and relationships. | Block the investigation and explain how to request access. |
| Inspect text | Open masked trace and exception details on demand. | Keep permitted summaries readable and identify the unavailable detail. |
| Reveal original | Deliberately reveal protected text under an approved policy. | Hide the action and reject direct requests. Leave this capability disabled by default. |
| Read registration | Optional enrichment when enabled. Label current step data with its read time. | Retain trace evidence and mark registration details unavailable. |

Masking reduces accidental exposure and can miss sensitive information. Warn users before revealing original content. Record the user, environment, time and authorization outcome for privileged reveals without recording the text itself. Exclude diagnostic bodies from analytics, shared URLs and persistent browser storage.

**Acceptance scenario.** Remove trace access while an investigation is open. The next denied read clears the investigation. If only registration access changes, clear that information and preserve authorized trace data. Sign-out clears all displayed diagnostic content.


**v4 gap.** The demo’s metadata-only identity is a simulation. Live sign-in verifies Dataverse access, but opening either text tab delivers both raw fields. For the hosted pilot, a reader without detail permission must receive neither field, even in network responses, cached content or error messages. Deliver only the requested masked field to permitted readers.

Keep raw reveal, registration enrichment and bulk export disabled for the pilot. Any later reveal needs a separate approved policy and a recorded audit decision before the server releases content. If the audit write fails, deny the reveal.

## 5. Search scope and reusable filters

### FND-01 · P0 · Search by identifier or symptom

Display the active account, environment, query interval, UTC time basis, refresh time and retrieval status. Begin a live search with the last hour. Offer 15 minutes, one hour, six hours, 24 hours and a custom range up to 24 hours. Include the start of the row creation interval and exclude its end. This revises the earlier 15-minute default to match v4.

1. Accept one nonzero GUID and an explicit type for correlation, request or trace log. Reject a malformed value before querying. A typed ID bypasses the recent time window and displays that exception. One request search can find several correlations.
2. Support a class prefix, message, primary table, execution mode, minimum depth, minimum duration and exception presence. Require every row-level condition to match the same execution. An unknown exception status cannot qualify as confirmed absence.
3. Group by known correlation and list isolated rows separately. Show matching row count, latest match, representative operation, highest matching depth and longest matching duration. Separate the search figures from expanded context. Indicate incomplete results and allow cancellation.

**v4.** Live filters narrow loaded metadata. Only the interval or typed ID goes to Dataverse. Result cards can describe a whole group. Hosted searches must apply supported predicates at the source and label any local-only narrowing. A result limited by paging must never imply that the organization has no other matches.

### FND-02 · P1 · Refine and reuse a search

Add registration step and depth range filters, removable criteria and a clear-all action. Store only permitted criteria and a name, scoped to the tenant, organization and owner. Support rename and deletion. Recalculate relative dates when reopening. Keep absolute dates fixed. Recheck access and execute a new search.

**Acceptance.** Reopen a saved last-hour class filter after new activity. Verify the dates move and the new match appears. Change the account or environment and verify the view is inaccessible. Demo views are reusable across sample profiles. Hosted views require isolation.

## 6. Correlation across operations

### TRC-01 · P0 · Expand a match

Opening one matching execution retrieves the accessible rows with the same valid correlation ID in the active organization. Remove the original search constraints during expansion. Keep matching rows highlighted and provide Next match. Returning to search restores its filters, position and selection.

Group known request IDs within the investigation. Show message, table, mode and depth for each execution. Keep repeated invocations separate, even for the same plug-in and step. Rows without request IDs remain individually inspectable. Treat missing, invalid and all-zero correlation IDs as isolated rows.

### TRC-02 · P0 · Explain relationships and timing

Synchronize a waterfall, operation tree and sortable execution list. Identify asynchronous rows in text and preserve their separate timing. Display unknown timing explicitly. Local filtering may simplify the view while preserving evidence from hidden rows.

Depth describes nesting. A possible caller requires a single plausible synchronous execution at the preceding depth with trustworthy timing. Label it Inferred and explain the evidence. When timing is coarse, candidates compete or pages remain unread, withhold the link and explain why. Show alternative candidates when available.

**Acceptance scenario.** Searching for Warehouse.ValidateAllocation in the sample order reveals four executions across three requests. Two depth-one steps create the order. A depth-two update touches stock and a depth-three create attempts an allocation. With precise sample timings, ReserveStock may enclose RecalculateAvailability, which may enclose ValidateAllocation.

Introduce a second plausible caller. Both alternatives remain visible without a chosen parent. Remove every row except the allocation. Its depth stays at three and the investigation identifies missing context.


**Evidence rules.** A trusted explicit parent ID can establish a relationship inside the same group. Reject self-links, cycles and contradictory parents. Inferred links need agreement from every compatible execution in the child request. Timing can never resolve a missing identity across environments or correlations.

**v4.** The sample clock supports conservative inference. Live and imported timing is uncalibrated. Keep those links unresolved while retaining candidate explanations. Restrict explicit dependency spans to trusted instrumentation. A missing request ID remains isolated at the operation level. Multiple invocations of the same class remain separate evidence.

## 7. Inspection and sharing

### INS-01 · P0 · Preserve the selected execution

Selecting a bar, outline entry or table row opens the same inspector. Changing views preserves the selection. The user can move between matching rows and recorded exceptions without losing the broader investigation.

| Inspector view | Information and behavior |
| --- | --- |
| Context | Show the full plug-in class, request, operation, table, depth, mode and available identifiers. Keep constructor duration, execution duration and row creation time distinct. |
| Trace messages | Load permitted text on demand. Preserve line order, offer wrapping and literal search, and explain that earlier lines may have been truncated. |
| Exception | Display the recorded exception as plain text. Distinguish absent details from inaccessible or unread details. |
| Evidence | Explain each proposed caller, alternative or missing link. Let the user inspect a candidate and return to the selected execution. |
| Optional registration | Where available, label the step configuration as current and show when it was retrieved. Historical settings can differ. |

In the order example, the allocation exception reads “Insufficient stock”. The trace shows eight units requested and five available. The other two exceptions describe wider failures. Sort recorded exceptions by descending depth, then start time. The first entry is a navigation aid. Three exceptions can describe a single failure.

### INS-02 · P1 · Share an authorized view

Copy a link containing the approved environment reference and identifiers needed to reopen the selection. Support a row-only link when correlation is unavailable. Include no diagnostic text. Verify recipient access and membership on open. Explain an expired or inaccessible selection without displaying an unrelated record.


**v4 gap.** The link flow checks the active profile. A missing linked row can leave a warning and select another execution. Block release of sharing until a revoked, missing or mismatched target leaves the requested detail empty and offers an explicit return to search.

The Events tab is for recorded instrumentation. Preserve trace line order and avoid inventing event timestamps. The hosted inspector must distinguish unknown exception evidence, an empty field, an expired row and denied detail permission.

## 8. Reporting and investigation scope

### REP-01 · P1 · Make every measure inspectable

A support lead investigating a slowdown needs to compare plug-ins over the same period. Reports inherit the selected environment and show their interval, active filters, capture information, last refresh and number of rows read. Let users open the matching rows for each group and return without losing the report.

| Measure | Product rule |
| --- | --- |
| Executions and correlations | Count distinct execution rows and distinct known correlations separately. Show how many rows lack usable identifiers. |
| Exception evidence | Report rows with an exception field present and distinct affected correlations. Show unknown evidence separately. Avoid treating either count as failed business transactions. |
| Duration by plug-in | Group by full class, step, mode, message and primary table. Show valid sample size, median, longest duration and cumulative time. Show the 95th percentile with at least 20 valid samples. |
| Observed window | Within one investigation, measure from the earliest start to the latest end among complete intervals. Show the number of timed rows used. |

A search report includes only rows satisfying its original filters. Opening a correlation can reveal additional rows. Those rows must never increase the report's counts. Label incomplete reads and suppress population percentiles and rates during partial retrieval. Exception-only capture cannot establish an overall failure rate.

**Acceptance scenario.** The sample order includes four execution durations totaling 390 milliseconds. They overlap. Its observed window is 225 milliseconds and the longest individual execution is 200 milliseconds. The interval union covers 220 ms and leaves a 5 ms gap. Show the values with units. A report limited to ValidateAllocation contains just one matching execution and no 95th percentile.


**v4 scope.** Explorer metrics use matching rows. Analytics uses all loaded rows for a sample environment or the last live query. Label both populations and show the refresh time when moving between them. A group can appear in several trend intervals. Never add per-interval distinct counts to obtain the period total.

**Acceptance.** The Contoso UAT catalog sample has 24 timed NormalizeSku rows with P95 of 82 ms. Opening that performance row displays 25 executions while keeping 24 matches. With 19 valid durations, hide P95. With an incomplete row read, hide both median and P95.

## 9. Usability and recovery

### NFR-01 · P0 · Accessibility and response targets

Support keyboard navigation from connection through search, selection, inspector and return. Maintain visible focus. Announce loading progress and selection changes to screen readers. Provide a textual equivalent for every bar, warning and inferred relationship. Target WCAG 2.2 AA. At 200 percent zoom, keep actions reachable and stack details below the selection when space is limited.

Measure the following response targets at the 95th percentile over at least 100 warm runs in a representative sandbox. Record throttled samples separately.

| Task | Target |
| --- | --- |
| Open the first 250 search results | Within three seconds of submitting the search. |
| Explore a correlation with 1,000 rows | Interactive within five seconds of selection. |
| Change selection or view locally | Within 200 milliseconds, excluding new detail reads. |

### NFR-02 · P0 · Recover from incomplete reads

Show the number of rows retrieved and distinguish paging progress from capture coverage. A completed read cannot recover deleted rows or operations that were never logged. When available, display the current tracing setting with its observation time.

Provide Cancel and Resume during a long read. When Dataverse imposes a delay, show the next retry opportunity. If a read stops at a limit, preserve the selected match, label the investigation partial and withhold inferred links. Resuming must never duplicate rows.

**Acceptance scenario.** Interrupt retrieval before the possible parent arrives. The child remains inspectable. Resume and confirm the parent appears once. If the row has since expired, clear unavailable text and offer a refresh without implying that the operation never occurred.


**v4 gap.** Retry starts a fresh read after cancellation. The hosted viewer must distinguish Resume from Restart. If a continuation expires, explain that the source may have changed and start a new search only after a user decision. A fresh read cannot silently replace the prior set.

**Acceptance.** Complete the workflow using only a keyboard and repeat with a screen reader. At narrow widths switch between Groups and Investigation without losing the selected row. A browser test passing at 320 pixels is only one input to the accessibility review.

## 10. Trace Explorer workspace

### UX-01 · P0 · Preserve investigation context

Keep the v4 split workspace. The results list, correlated graph and execution inspector must refer to the same environment and selection. Make each navigation action available by keyboard, with a visible focus indicator. Allow users to collapse summary metrics without changing the current query.

![The v4 workspace shows the result list beside a nested account update with explicit links and a trace inspector.](../v4/images/trace-explorer.png)

**Interaction test.** Resize the result list, operation labels and graph height. Zoom the timeline, fit it to the available width and enter focus mode. Switch from Waterfall to Operation tree and Executions. Verify the same execution, highlighted hits, account and evidence remain identifiable. Exit focus mode with Escape and return to the previous result position.

On narrow screens show one pane at a time. Provide equivalent text for every icon, bar, status and relationship. The Executions view in v4 is chronological. Hosted sorting may reorder the list without changing its relationships.

## 11. Investigations and offline data

### WRK-01 · P1 · Reopen and compare authorized investigations

Let users bookmark the current investigation and add a private note for the session. Show the lifetime before saving. Reopening must fetch the authorized data again. End live note access on reload, disconnect or account change. Persistent shared notes require a separate retention decision.

Compare two groups only within the same authorized scope. Label their windows, coverage and sample sizes. Group by full plug-in type and expose operation differences. Show overlapping duration sums as cumulative work. An absent duration makes the relevant difference unavailable. A slower sample alone cannot establish a regression.

**v4.** Offline bookmarks and notes can persist in this browser. Connected bookmarks stay in memory. A live comparison can use a bounded comparison group against an expanded selection. Show this distinction before anyone interprets a difference.

### LAB-01 · Reference · Keep local investigation separate

The offline artifact contains 7 environments in 4 fictional tenants, 15 guided scenarios, 10,277 executions and 1,130 sample dependency spans. It opens with a 24-hour window over a fixed archive. Demo activity affects the current tab only. The archive gives no assurance about Dataverse retention.

| Mode | Available behavior | Boundary |
| --- | --- | --- |
| Demo | Switch sample accounts, compare traces, save views and generate activity. | Synthetic permissions cannot certify live access. |
| Import | Read a local record array, OData response or Studio JSON. | Limit to 5 MiB and 5,000 rows. Keep payloads in memory. Treat missing organization IDs as one source per file. |
| Export | Save local JSON or CSV for a selected group, matching groups or environment. | JSON may contain raw text. CSV omits bodies. Warn that matched groups include surrounding rows. |

**Acceptance.** Block network access and import a file with duplicates, an external continuation and literal markup. Render the text safely, deduplicate IDs and show incomplete coverage. Ignore supplied links and parent claims. Reimporting a JSON export must recompute relationships. Keep these file features outside the hosted pilot.

## 12. Release gates and ownership

### OPS-01 · P0 · Operate and withdraw the service safely

Assign an incident owner, monitor read latency, errors, throttling and partial results, and rehearse rollback before pilot entry. Exclude diagnostic bodies and sensitive query values from service logs. A confirmed disclosure or cross-organization result blocks rollout. Disable affected routes, revoke sessions and preserve restricted audit evidence.

### Decisions and evidence

| Gate | Requirement coverage | Required evidence |
| --- | --- | --- |
| G0 reference | LAB-01 and existing tests | Freeze the v4 build, fixtures, documented gaps and review process. |
| G1 connection | ENV-01, ENV-02, SEC-01 | Verify two sandboxes, two identities, denied access, a wrong target and a late response. |
| G2 retrieval | FND-01, TRC-01, NFR-02 | Reconcile matching and expanded IDs. Exercise partial pages, cancellation, resume and expiry. |
| G3 investigation | TRC-02, INS-01, UX-01 | Verify evidence, timing, masked detail, keyboard operation and selection across views. |
| G4 pilot | NFR-01, OPS-01 and all P0 | Meet entry checks before admitting users. Evaluate outcomes and obtain pilot sign-off before expansion. |
| G5 release scope | FND-02, INS-02, WRK-01, REP-01 | Verify private views, links under the recipient’s access, comparison and report calculations. |
| G6 rollout | All P0 and P1 | Confirm a staged release, rollback rehearsal, operational ownership and recorded approval. |

The environment owner confirms eligible organizations, consent, licensing, field access and retention. The product owner records exceptions and decides scope. Security and operations can stop a rollout. A missed gate shifts dependent work. Dates never waive a failed control.

The accompanying SDD implementation plan defines the work items, examples, tests and approval record for every gate. Changes to an accepted behavior must update its specification, regression tests and design decision in the same review.
