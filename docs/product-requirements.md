# Dataverse Studio product requirements

**Trace Explorer for Windows**

A Power Platform developer, architect or consultant should be able to open Studio, sign in with Microsoft, choose a Dataverse sandbox and follow a failed operation across plug-ins, requests and depths. The first desktop release targets Windows x64. Users should need neither a personal application registration nor a hosted Studio service.

**Current status.** WPF with WebView2, Electron and Avalonia are [evaluation builds](../desktop/README.md). They share the Trace Explorer workspace and correlation engine. The packages are unsigned. The [synthetic Windows comparison](../specs/002-desktop/phase-7/comparison.md) is complete. Product and Engineering approved [G7](../specs/002-desktop/phase-7/decision.md) with WPF and WebView2 as primary and Avalonia and Electron as fallbacks. Managed client devices, live Microsoft sign-in and Dataverse access still require qualification. No desktop release has been approved.

**Decision history.** [G0](../specs/001-trace-explorer/phase-0/README.md#decision-log) approved the v4 reference and hosted design on 29 December 2026. The desktop-first strategy gives the installed application priority. The hosted option retains its external Linux VPS design, open G1–G5 reviews and [G6 hold](../specs/001-trace-explorer/phase-6/decision.json). Desktop work can advance independently.

**How to read this document.** Section 3 sets seven desktop requirements for G7–G13. Sections 4–13 preserve the 16 baseline requirements and identify where hosted and v4 behavior differs. The [implementation plan](implementation-plan.md) maps delivery tasks to decisions. The [technical design](technical-design.md) describes how each runtime protects the investigation.

### Pilot outcomes

Use these targets for both the desktop beta and the hosted pilot. Evaluate each independently against the team's current tool. Alternate equivalent cases and retain at least ten attempts per tool, including failures. Compare paired successful handoffs using the median time for each tool. A missing comparison or a zero baseline requires a new measurement. Record the build, participant role, case and result without diagnostic text.

| Outcome | Target | How to measure |
| --- | --- | --- |
| Find the failure | At least 9 of 10 attempts succeed without coaching. | Start with a class name and finish on the expected exception in the correct environment. |
| Reduce triage time | Cut median time by at least 30 percent. | Time each successful attempt through a written handoff. Report unsuccessful attempts separately. |
| Explain uncertainty | At least 9 of 10 explanations are accurate. | Ask users to explain an ambiguous caller and a missing parent in their own words. |
| Protect access | Zero unauthorized disclosures. | Exercise every denied role, environment switch and shared link in the release test set. |

A confirmed disclosure blocks rollout regardless of other scores. The product owner reviews the results with support and the environment owner.

## 1. Product scope and delivery

### Primary path on Windows

An installed application connects directly to Dataverse using the signed-in user's rights. This lets a consultant investigate a customer's authorized sandbox from a managed workstation without installing a Dataverse solution, changing plug-in code or deploying a new web service. The publisher maintains the application registration and software distribution. Each organization retains control of consent, endpoint policy and Dataverse privileges.

| Situation | Expected experience |
| --- | --- |
| First evaluation | Choose **Explore sample data** without an account. The sample label remains visible throughout the investigation. |
| First live investigation | In a publisher-configured build, sign in through the system browser, complete MFA if required and select a discovered sandbox. Confirm the destination before Studio queries traces. |
| Switching clients | Disconnect, change directory or account and select another verified organization. The old investigation disappears, including detached windows and pending results. |
| Sharing a finding | Copy a minimal trace identifier. A colleague pastes it into **Open link** in their own authorized session. Studio checks access again before showing any detail. |
| Central deployment | Organizations that require a shared service can evaluate the existing hosted track under G1–G6. A hosted link requires a verified recipient session. |

### Release boundary

Start with two approved commercial Dataverse Online sandboxes. Keep access delegated and read-only. Each additional directory requires consent and verified isolation. Production access, sovereign clouds and unattended sign-in are outside the initial desktop scope. A desktop release does not authorize the hosted rollout.

Studio can inspect existing plug-ins without an Application Insights dependency. Registration changes, changes to logging, replay, general data editing, continuous collection and cross-organization joins are outside this release. Offline evaluation uses fictional data. Never turn an authorized investigation into an offline archive without separate approval.

## 2. Users and workspace priorities

Support engineers and plug-in developers share the investigation. Consultants and architects may change customers and tenants several times a day. An environment owner decides who can connect, while a support lead uses bounded reports to identify patterns worth investigating. Studio navigation should accommodate these tasks and future modules.

### User stories

| User | Job to complete | Evidence of success |
| --- | --- | --- |
| Consultant | Move between customer directories on one device. | A previous customer’s searches, diagnostics and links cannot appear under the next identity. |
| Solution architect | Explain a slow operation involving several steps. | Distinguish elapsed time from total execution time, and identify which caller relationships the evidence supports. |
| Support engineer | Find the trace behind a failed order and give a developer a usable lead. | Open the recorded exception and share the selected row without copying sensitive text into a ticket. |
| Plug-in developer | Follow a nested update across different plug-ins and requests. | Explain the depth changes, timing and plausible callers while identifying gaps. |
| Support lead | Determine which executions merit a closer look during a reported slowdown. | Inspect the sample size and duration distribution, then open the underlying executions. |
| Environment owner | Let a team inspect test data while limiting production access. | Verify the available environments and demonstrate that an unauthorized link reveals no diagnostic content. |

### Workspace and priorities

After connection, open Trace Explorer. The v4 navigation reference also describes companion views. Overview surfaces recent signals. Analytics summarizes a defined population. Investigations stores bookmarks. Trace Explorer compares two groups. Environments manages connections. Settings holds display preferences. The Scenario library guides learning in demo mode.

**Shared essentials.** Deliver verified connections, secure search, full correlation expansion, evidence review, masked inspection, accessible controls, recovery and operational monitoring. Gate unfinished features on both client and server. A disabled feature must not expose a usable API.

**Hosted general release.** Add scoped reusable searches, authorized links, bookmarks, comparison and report drill-down. Retain every pilot control. Prototype availability alone does not qualify a feature for deployment.

For desktop, P0 requirements block release. P1 items listed under a P0 decision must pass when included. Product may defer a P1 capability by naming the omitted behavior, its owner and the next review point. Disable the entire omitted path. Any feature included in a package must pass its access, isolation, accessibility and recovery checks.

The product owner accepts behavior. The environment owner verifies organization and consent. Security reviews diagnostic exposure. Support evaluates the handoff, and operations owns rollback.

## 3. Desktop release requirements

Each desktop decision applies to a named build, host, operating system and scope. Preserve the supporting test results, unresolved risks, reviewer and decision. A successful synthetic exercise establishes readiness for the next test. Live acceptance requires evidence from authorized environments.

| Requirement | Decision | Priority | Baseline coverage |
| --- | --- | --- | --- |
| DES-07 | G7 Provisional Windows host | P0 | LAB-01, UX-01, NFR-01 |
| DES-08 | G8 Verified desktop connections | P0 | ENV-01, ENV-02, SEC-01 |
| DES-09 | G9 Trace Explorer readiness | P0 | FND-01, TRC-01, TRC-02, INS-01, INS-02, REP-01, WRK-01, NFR-01, NFR-02, UX-01 |
| DES-10 | G10 Productivity scope | P1 | FND-02, WRK-01, UX-01, SEC-01 |
| DES-11 | G11 Signed distribution | P0 | OPS-01, SEC-01 |
| DES-12 | G12 Beta results and release | P0 | OPS-01 and all included capabilities |
| DES-13 | G13 Studio extension model | P1 | ENV-02, SEC-01, OPS-01 |

### DES-07 Windows host selection

Run the [same sample investigation](../desktop/START-HERE.md) in WPF, Electron and Avalonia on the same Windows x64 device, account and display scale. Record runtime prerequisites, three cold launches per host, time to a usable window and combined memory for the host, renderer and engine. Compare keyboard navigation, scrolling, zoom, recovery and shutdown.

**Pass condition.** For Sales UAT, the chosen candidate must show four executions across three requests with a 225 ms span. Service QA must show only two executions for the reused correlation ID. Closing the app must stop its private engine. Document any failed cases and exclude unsafe candidates. Engineering and Product record a provisional choice with maintenance costs, supported platforms and reasons. Confirm the default only after G8.

**Approved pilot scope.** Windows 11 25H2 x64 is the minimum. Qualify serviced Pro and Enterprise devices and test each new version before adding it. Keep supporting and testing all three desktop apps until the project owner explicitly approves a change. WPF and Avalonia must explain how to restore WebView2 if it is unavailable. Choosing a fallback is explicit and requires a fresh sign-in. Never switch hosts to work around denied access. The [qualification matrix](../specs/002-desktop/phase-7/test-matrix.md) identifies outstanding client, zoom, assistive technology and recovery checks. Windows Server automation establishes synthetic behavior only.

### DES-08 Microsoft sign-in and sandbox discovery

The publisher [configures a public Microsoft Entra client](../desktop/PUBLISHER-SETUP.md) once. In the normal flow, users select **Sign in with Microsoft** without entering a URL, tenant ID or client ID. Support explicit account changes, a searchable environment list, cancellation, consent guidance and a useful empty state. An unconfigured build must explain setup and keep the offline sample available.

Keep URL entry and credential-free OAuth connection strings as alternative paths through the same checks. Reject embedded passwords, secrets and tokens. A favorite or recent environment is a shortcut that requires fresh verification. Offer persistent sign-in only by opt-in with operating system protection and a way to forget the account. Until that protection is verified, keep sessions in memory. If renewal fails, clear the old investigation and require sign-in before any further reads. Explain when the system browser may still remember the user.

**Pass condition.** Repeat the live matrix on all three Windows editions using two approved sandboxes, two permitted identities and one denied identity. Verify browser return after MFA, tenant, organization, user and trace-read privilege against administrator records. Exercise a delayed response, denied consent, revoked access, expiry, disconnect and cross-directory switching. No stale details, notes, searches or copied identifiers may open outside the verified scope. Record the default host decision and keep production destinations unavailable pending a separate scope decision.

### DES-09 Read-only investigation and operational readiness

Use an independently recorded nested operation to compare the exact matching and expanded trace IDs under the same identity and interval. Exercise paging, throttling, cancellation, resume, ambiguous callers, missing timestamps and deleted records. Verify the waterfall, tree, execution list and inspector stay synchronized. Reconcile report counts, timing percentiles, link targets and comparison scope against authorized source rows.

**Diagnostic policy.** Let users expand, scroll, search and wrap permitted text, follow exception frames and return to the selected execution. Render markup literally. The v4 C06 example includes explicit quantities and exception text. Product and Security must agree on the masked live expectation and repeat the scenario for permitted and denied readers. Use fictional examples for literal values until a separate policy authorizes disclosure.

**Pass condition.** Record every discrepancy and resolve incorrect attribution, data leakage or mismatched rows before acceptance. Meet NFR-01 targets on representative data. Repeat the workflow with keyboard and screen reader at 200 percent zoom. Verify L01 access boundaries and L02 assistive technology and session expiry on the desktop build. Any hosted verification remains a separate record.

### DES-10 Desktop productivity

Let users switch between light and dark themes, adjust columns and layout, navigate with shortcuts, save approved search criteria, open investigation tabs and detach the reader. Manual or scheduled refresh must show the last successful read, prevent overlapping requests and pause after throttling or lost access. Distinguish a refreshed dataset from the previous selection.

**Pass condition.** Reopen a saved relative search and verify new bounds. Switch accounts during refresh with two tabs and an expanded reader open. All previous evidence must clear in every window. Restart with only permitted preferences restored. Review export as a separate policy decision and leave live diagnostic export disabled.

### DES-11 Trusted installation and updates

Offer a signed installer and a portable package containing the same signed application. Automate builds, tests, dependency and secret scans, checksums and release preparation. Identify each approved build with a semantic version. Show publisher, version, prerequisites, release notes and update controls before installation. Offer automatic updates where device policy permits. A user must be able to defer an update without losing a current investigation.

**Pass condition.** Demonstrate installation, launch, upgrade, removal and recovery on clean and managed machines. Reject an altered package or unexpected signer. Interrupt an update and recover to a known supported version or stop safely. Verify that removal and rollback cannot restore expired authentication or trace data.

### DES-12 Beta and version 1 release

Recruit Power Platform developers, architects and consultants for a public beta. Admit the first cohort only after the supported host, live connection, investigation and distribution decisions pass. Record the included productivity features and any deferrals. Give participants setup instructions, sample cases, a private reporting route and instructions for withdrawing access.

**Pass condition.** Evaluate the pilot outcomes above, resolve release blockers and rehearse support escalation and withdrawal. Product, Engineering, Security and Support must record the approved scope or hold, exact build and recovery owner. Creating a package or completing a beta does not publish a release. Require separate authorization for public beta distribution and for publishing version 1.0. Keep the evaluation draft unpublished.

### DES-13 Extensions after version 1

Treat Trace Explorer as the first Studio module. Reuse the active connection, visible environment, permissions, navigation and cleanup behavior across future modules. Candidate areas include plug-in inspection, metadata, data queries, FetchXML, Web API, security, solutions, environment comparison, system jobs and analytics. Each needs an independent specification, data boundary and approval before delivery.

**Pass condition.** Exercise the module boundary with a read-only example. Reject undeclared operations, prevent access to sign-in secrets and clear pending reads and displayed data on disconnect. Disabling the example must leave Trace Explorer usable. A successful example confers no permission for writes or new cross-environment reads.

## 4. Environment and account selection

The hosted design anticipates a sandbox investigation followed by a separately authorized production review. Desktop version 1 is scoped to approved sandboxes. Studio must make the destination unmistakable throughout both investigations. One signed-in user may have several approved connections. Every investigation uses exactly one verified organization and one account.

**Flow order.** Hosted users choose an approved profile before connecting. Desktop users can sign in first to discover sandboxes. Both flows require a confirmed destination before any trace read.

### ENV-01 · P0 · Choose and verify an environment

1. Show the environments available to the user with display name, organization address, environment type and connection status. Distinguish demonstration data from live data in words.
2. Let the user select an approved destination and sign in with their work account when required. For a configured profile, show the target tenant and production status before sign-in. For a discovered environment, show the directory, host and sandbox label before connection. Bind the verified user and organization before any search can return data.
3. Keep the environment name, production designation and active identity visible on the dashboard, search, reports and detail screens. Use text alongside any color indicator.
4. Explain an unavailable environment, incorrect organization or denied trace privilege. Offer a return to the picker. A failed connection must never silently open another destination.

### ENV-02 · P0 · Switch without carrying over data

Switching clears results, selections, search history, reports and displayed text from the previous environment. Cancel outstanding work. A late reply or the browser's Back action must never restore another environment's content under the new heading.

Opening a permitted link to a different organization identifies the destination before switching. Show the original selected execution only after verification. A rejected change leaves the user in a clearly identified safe state.

**Acceptance scenario.** Give two environments the same sample correlation ID and different trace text. Start a slow query in one and switch to the other. Only the new organization's data may appear, even after the first query finishes.

### Current connection behavior

**v4.** Demo accounts simulate access separately in each tab. The local connector supports profiles across configured Microsoft Entra directories and prompts for an account on every sign-in. Tabs in one browser profile share a live session. Switching signs out the prior connection and invalidates its reads. Two simultaneous live identities require separate browser profiles.

**Release test.** Repeat the switch between two accounts on the same destination, between two approved destinations and, where enabled, across tenants. Repeat with sign-in cancelled. Verify a stale tab, cached page and late response cannot restore the former account’s results or notes. A failed switch must leave the viewer disconnected.

## 5. Access to diagnostic data

### SEC-01 · P0 · Enforce user permissions

Studio reads through the signed-in user's Dataverse identity. The organization decides who may read Plug-in Trace Log records. Studio can further limit capabilities inside the application. A shared link, report or saved view grants no additional access.

Trace text may contain customer data, secrets or record identifiers. Begin with the minimum information needed to find a row. The following capabilities are separate policy decisions in the hosted service. An environment owner can grant them in different combinations.

| Capability | Permitted experience | Behavior when denied |
| --- | --- | --- |
| Investigate | Read authorized execution summaries and relationships. | Block the investigation and explain how to request access. |
| Inspect text | Open masked trace and exception details on demand. | Keep permitted summaries readable and identify the unavailable detail. |
| Reveal original | Deliberately reveal protected text under an approved policy. | Hide the action and reject direct requests. Leave this capability disabled by default. |
| Read registration | Optional enrichment when enabled. Label current step data with its read time. | Retain trace evidence and mark registration details unavailable. |

**Desktop boundary.** Require both delegated Dataverse read access and a current [desktop permission](../specs/002-desktop/phase-8/access-policy.md) before investigation. Summary-only readers can correlate traces without retrieving message or exception bodies. Masked readers can inspect authorized fields. Deny absent or unverifiable grants. Invalidate the investigation on permission loss. An administrator must approve and verify each role for each environment before live admission.

Masking reduces accidental exposure and can miss sensitive information. Warn users before revealing original content. Record the user, environment, time and authorization outcome for privileged reveals without recording the text itself. Exclude diagnostic bodies from analytics, shared URLs and persistent browser storage.

**Acceptance scenario.** Remove trace access while an investigation is open. The next denied read clears the investigation. If only registration access changes, clear that information and preserve authorized trace data. Sign-out clears all displayed diagnostic content.

**v4 gap.** The demo’s metadata-only identity is a simulation. The v4 local connector verifies Dataverse access and returns both raw fields when either text tab opens. For the hosted pilot, a reader without detail permission must receive neither field, even in network responses, cached content or error messages. Deliver only the requested masked field to permitted readers.

Keep raw reveal, registration enrichment and bulk export disabled for the pilot. Any later reveal needs a separate approved policy and a recorded audit decision before the server releases content. If the audit write fails, deny the reveal.

## 6. Search scope and reusable filters

### FND-01 · P0 · Search by identifier or symptom

Display the active account, environment, query interval, UTC time basis, refresh time and retrieval status. Begin a live search with the last hour. Offer 15 minutes, one hour, six hours, 24 hours and a custom range up to 24 hours. Include the start of the row creation interval and exclude its end. This revises the earlier 15-minute default to match v4.

1. Accept one nonzero GUID and an explicit type for correlation, request or trace log. Reject a malformed value before querying. A typed ID bypasses the recent time window and displays that exception. One request search can find several correlations.
2. Support a class prefix, message, primary table, execution mode, minimum depth, minimum duration and exception presence. Require every row-level condition to match the same execution. An unknown exception status cannot qualify as confirmed absence.
3. Group by known correlation and list isolated rows separately. Show matching row count, latest match, representative operation, highest matching depth and longest matching duration. Separate the search figures from expanded context. Indicate incomplete results and allow cancellation.

**v4.** Live filters narrow loaded metadata. Only the interval or typed ID goes to Dataverse. Result cards can describe a whole group. Hosted searches must apply supported predicates at the source and label any local-only narrowing. A result limited by paging must never imply that the organization has no other matches.

### FND-02 · P1 · Refine and reuse a search

Add registration step and depth range filters, removable criteria and a clear-all action. Store only permitted criteria and a name, scoped to the tenant, organization and owner. Support rename and deletion. Recalculate relative dates when reopening. Keep absolute dates fixed. Recheck access and execute a new search.

**Acceptance.** Reopen a saved last-hour class filter after new activity. Verify the dates move and the new match appears. Change the account or environment and verify the view is inaccessible. Demo views are reusable across sample profiles. Hosted views require isolation.

## 7. Correlation across operations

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

## 8. Inspection and sharing

### INS-01 · P0 · Preserve the selected execution

Selecting a bar, outline entry or table row opens the same inspector. Changing views preserves the selection. The user can move between matching rows and recorded exceptions without losing the broader investigation.

| Inspector view | Information and behavior |
| --- | --- |
| Context | Show the full plug-in class, request, operation, table, depth, mode and available identifiers. Keep constructor duration, execution duration and row creation time distinct. |
| Trace messages | Load permitted text on demand. Preserve line order, offer wrapping and literal search, and explain that earlier lines may have been truncated. |
| Exception | Display the recorded exception as plain text. Distinguish absent details from inaccessible or unread details. |
| Evidence | Explain each proposed caller, alternative or missing link. Let the user inspect a candidate and return to the selected execution. |
| Optional registration | Where available, label the step configuration as current and show when it was retrieved. Historical settings can differ. |

In the fictional v4 order example, the allocation exception reads “Insufficient stock”. The trace shows eight units requested and five available. The other two exceptions describe wider failures. Sort recorded exceptions by descending depth, then start time. The first entry is a navigation aid. Three exceptions can describe a single failure.

### INS-02 · P1 · Share an authorized view

Desktop users exchange a portable identifier through **Copy link** and **Open link**. Never share the temporary local application address. For the hosted flow, copy a link containing the approved environment reference and identifiers needed to reopen the selection. Support a row-only link when correlation is unavailable. Include no diagnostic text. Verify recipient access and membership on open. Explain an expired or inaccessible selection without displaying an unrelated record.

**v4 gap.** The link flow checks the active profile. A missing linked row can leave a warning and select another execution. Block release of sharing until a revoked, missing or mismatched target leaves the requested detail empty and offers an explicit return to search.

The Events tab is for recorded instrumentation. Preserve trace line order and avoid inventing event timestamps. The hosted inspector must distinguish unknown exception evidence, an empty field, an expired row and denied detail permission.

## 9. Reporting and investigation scope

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

## 10. Usability and recovery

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

## 11. Trace Explorer workspace

### UX-01 · P0 · Preserve investigation context

Keep the v4 split workspace. The results list, correlated graph and execution inspector must refer to the same environment and selection. Make each navigation action available by keyboard, with a visible focus indicator. Allow users to collapse summary metrics without changing the current query.

![The v4 workspace shows the result list beside a nested account update with explicit links and a trace inspector.](../v4/images/trace-explorer.png)

**Interaction test.** Resize the result list, operation labels and graph height. Zoom the timeline, fit it to the available width and enter focus mode. Switch from Waterfall to Operation tree and Executions. Verify the same execution, highlighted hits, account and evidence remain identifiable. Exit focus mode with Escape and return to the previous result position.

On narrow screens show one pane at a time. Provide equivalent text for every icon, bar, status and relationship. The Executions view in v4 is chronological. Hosted sorting may reorder the list without changing its relationships.

## 12. Investigations and offline data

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

**Acceptance.** Block network access and import a file with duplicates, an external continuation and literal markup. Render the text safely, deduplicate IDs and show incomplete coverage. Ignore supplied links and parent claims. Reimporting a JSON export must recompute relationships. Keep these v4 file features outside the hosted pilot and initial desktop release.

## 13. Release gates and ownership

### OPS-01 · P0 · Operate and withdraw the service safely

Assign an incident owner, monitor read latency, errors, throttling and partial results, and rehearse rollback before pilot entry. Exclude diagnostic bodies and sensitive query values from service logs. A confirmed disclosure or cross-organization result blocks rollout. Disable affected routes, revoke sessions and preserve restricted audit evidence.

### Hosted decisions and evidence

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

The accompanying [SDD implementation plan](implementation-plan.md) defines the work items, examples, tests and approval record for every gate. Changes to an accepted behavior must update its specification, regression tests and design decision in the same review.
