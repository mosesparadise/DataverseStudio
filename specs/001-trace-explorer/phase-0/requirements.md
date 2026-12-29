# T02 requirement evidence and gap review

**Phase 0 · G0 · Product lead · Support review pending**

Use this matrix to decide which trace investigations the hosted viewer must preserve and where v4 needs stronger safeguards. It covers all 16 identifiers in the [v4 PRD](../../../docs/product-requirements.md). The classifications describe the local reference only. Product and engineering have not approved the baseline. No real tenant access, pilot result or release approval is claimed.

## Review basis

Compare the [original results](../baseline.md) with the [T01 rerun](evidence/results.json). Both exercised synthetic data and simulated Microsoft and Dataverse responses. Record support findings and dated decisions in the [G0 review](README.md). Keep any protected evidence in an approved restricted location.

- **Demonstrated** means the reference exercises the stated outcome and its adverse case within the intended scope.
- **Partially demonstrated** means some behavior is observable but a material behavior, protection or verification is missing.
- **Proposed** means the outcome still needs an operational or product implementation. Related local tests cannot establish it.

The proposed priorities retain **11 P0** pilot requirements, **4 P1** general release requirements and **1 Reference** requirement for offline use. The current assessment is **1 Demonstrated**, **14 Partially demonstrated** and **1 Proposed**. A missing access control blocks exposure of the affected feature even when its priority is P1.

## Evidence and gaps

The first gate follows the [verification ledger](../spec.md). The examples use the original tags in [connection scenarios](../acceptance.feature), [correlation scenarios](../correlation.feature) and [hosted scenarios](../hosted.feature). Tags identify review examples. The named checks below identify executable evidence for the specific behaviors exercised. The Gherkin files have no automated runner.

| ID | Priority | Classification | First gate and review scenarios | Observable v4 behavior and evidence | Gap and acceptance decision |
| --- | --- | --- | --- | --- | --- |
| ENV-01 | P0 | Partially demonstrated | G1 · @A01 @A02 @H02 | Configured profiles support multiple directories. The connector checks account claims, organization and trace access. See [connection checks](#connection-checks). | **Access risk.** Require a user-filtered catalog and named destination before sign-in. Verify two real sandboxes, rejected targets, allowed empty results and unavailable optional settings. |
| ENV-02 | P0 | Partially demonstrated | G1 · @A03 @H02 @H12 @H14 | Switching replaces the shared browser session, cancels old reads and clears stale tabs in the simulation. See [switch checks](#switch-checks). | **Access risk.** The local adapter accepts an omitted session generation. Reject missing and stale generations. Repeat same-profile account rotation, failed sign-in, Back and delayed replies with no old text, notes or views. |
| SEC-01 | P0 | Partially demonstrated | G1 · @A02 @A04 @H02 @H03 @H09 @H11 @H13 | Summaries omit diagnostic text. A revoked trace privilege clears access in simulation. Either live text tab retrieves both original fields. See [permission checks](#permission-checks). | **Pilot blocker.** Enforce separate summary and detail permissions before transmission. Deliver only the requested masked field. Deny on masking failure. Keep reveal and bulk export off. Inspect responses, logs and cached data. |
| FND-01 | P0 | Partially demonstrated | G2 · @H04 @H05 | The connector defaults to the last hour by UTC row creation time. Typed IDs bypass the range. Additional filters apply to one loaded execution. See [search checks](#search-checks). | **Evidence risk.** A bounded local filter may omit source matches. Push supported predicates to Dataverse, expose local scope, custom ranges and refresh time, then verify match-only result summaries and both interval boundaries. |
| TRC-01 | P0 | Partially demonstrated | G2 · @C01 @C02 @H05 @H06 @H15 | One UAT allocation hit opens four executions across three requests. Invalid correlations stand alone. A partial expansion retains the original hit. See [expansion checks](#expansion-checks). | **Evidence risk.** Reconcile exact IDs with an independent authorized read. Exercise reused IDs across organizations, one request in two correlations, a related row outside the window, changing pages and return to the original search position. |
| NFR-02 | P0 | Partially demonstrated | G2 · @A05 @A06 @H06 | v4 flags partial reads, bounds retries, preserves known hits and can leave exception evidence unknown. Retry starts a fresh read. See [recovery checks](#recovery-checks). | **Evidence and access risk.** Show progress and retry time. Resume from a scoped continuation, deduplicate repeated rows, reject reuse by another identity and require an explicit restart after expiry. Distinguish retrieval status from logging coverage. |
| TRC-02 | P0 | Partially demonstrated | G3 · @C01 @C03 @C04 @C05 @H06 @H07 | Calibrated sample links require one agreed synchronous caller at the preceding depth. Competing callers remain unselected. Imported and connected timing is uncalibrated. See [caller checks](#caller-checks). | **Evidence risk.** Preserve ambiguity after filtering, sorting and worker transfer. Reject incompatible request contexts and cyclic claims. The v4 execution list is chronological. Add sorting without changing the graph. Keep live inference off until calibrated. |
| UX-01 | P0 | Partially demonstrated | G3 · @H08 @H16 | Three resizable separators, collapsible metrics, zoom to fit, focus mode and narrow panes are exercised in [workspace checks](#workspace-checks). | Verify one trace ID, account, hit set, evidence and result position through the combined keyboard, sorting and layout sequence. Confirm equivalent text and spoken selection state with support. |
| INS-01 | P0 | Partially demonstrated | G3 · @C06 @H03 @H08 @H09 | The inspector follows a selected execution. Next visits recorded exceptions by depth then start time. The first selection does not prove causality. See [inspection checks](#inspection-checks). | **Access risk.** Verify that a delayed response cannot replace the current row and denied fields never arrive. Show constructor timing separately. Distinguish unknown, empty, denied and expired detail. Verify source order and truncation warnings. |
| NFR-01 | P0 | Partially demonstrated | G4 · @H08 @H10 | [Workspace checks](#workspace-checks) exercise keyboard controls and layouts from 320 to 1366 pixels. They do not establish WCAG conformance or hosted latency. | Complete keyboard, screen reader, contrast and 200% zoom review against WCAG 2.2 AA. Measure at least 100 warm runs per task. P95 targets are 3 s for 250 rows, 5 s for 1,000 rows and 200 ms for local selection. Separate failures and throttles. |
| OPS-01 | P0 | Proposed | G4 · @H11 @H16 | [Switch checks](#switch-checks) cover local session invalidation only. No hosted emergency stop, monitoring, rollback drill or signed pilot outcome is demonstrated. | **Operational blocker.** Name the incident owner, exercise alerting and scoped shutdown, invalidate affected sessions, verify sanitized audit evidence and rehearse restore or continued disablement before pilot entry. Record pilot outcomes separately. |
| FND-02 | P1 | Partially demonstrated | G5 · @H12 | Demo filters can be saved, reapplied and deleted across sample profiles. The [search checks](#search-checks) exercise predicates only. No executable owner-isolation test exists for hosted views. | **Access risk.** Bind permitted criteria to tenant, organization and owner. Add registration step, depth range, rename and explicit removal. Recalculate relative intervals, preserve absolute dates and deny other owners every read or change. |
| INS-02 | P1 | Partially demonstrated | G5 · @H13 @H17 | A link can reload a selected record in an authorized simulated session. A missing target may warn and select another execution. See [link and bookmark checks](#link-and-bookmark-checks). | **Sharing blocker.** Reauthorize the recipient and verify exact profile, group and row membership. Accept an authorized isolated row. Missing, revoked or mismatched targets must leave detail empty and offer a deliberate return to search. |
| WRK-01 | P1 | Partially demonstrated | G5 · @H14 @H17 | Connected notes and bookmarks stay in the tab. Reopen performs a fresh lookup. Comparison can pair expanded context with bounded results. See [link and bookmark checks](#link-and-bookmark-checks). | Verify the same authorized scope, window, coverage and sample size on both sides. Withhold the difference for missing durations. Check that reload, logout and account switch purge notes and both comparison selections. |
| REP-01 | P1 | Partially demonstrated | G5 · @C04 @C07 @C08 @C09 @H15 | Explorer counts matching rows. Analytics uses the loaded environment or last live query. The catalog pivot retains 24 matches among 25 executions and a P95 of 82 ms. See [report checks](#report-checks). | **Evidence risk.** Label each population and refresh time. Independently reconcile distinct IDs, unknown exceptions and 16 trend intervals. Suppress P95 at 19 valid durations and both percentiles during partial retrieval. Never infer transaction failure rates. |
| LAB-01 | Reference | Demonstrated | G0 · @H01 | With network blocked, duplicate rows appear once, markup stays literal and a continuation produces a partial warning. JSON excludes configuration and CSV omits bodies. See [offline checks](#offline-checks). | Preserve offline limits of 5 MiB and 5,000 records. Use one organization per file if IDs are missing. Warn that JSON may contain raw text and matching groups include context. Keep file operations outside the hosted release. |

## Executable evidence index

Names in code formatting below are test titles, Python method names or exact messages emitted by the simulated browser walkthrough. Use the linked source to check the actual assertions. An adjacent check cannot establish a missing control.

### Connection checks

In [server tests](../../../v4/server/server.test.mjs), review `tenant or nonce mismatches and missing read privilege never activate a session` and `untrusted continuation, mismatched IDs and wrong organization fail closed`. These use simulated responses.

### Switch checks

The [server tests](../../../v4/server/server.test.mjs) include `switching cancels old reads, rejects stale cookies and binds the new organization` and `choosing another account in the same profile rotates the cookie and the MSAL cache`. The [browser walkthrough](../../../v4/server/browser-smoke.mjs) reports `Passed tenant and account switch, stale-tab clearing, expired row and access revocation.` Check the optional generation comparison in [server.mjs](../../../v4/server/server.mjs) before reviewing @H02.

### Permission checks

The [server tests](../../../v4/server/server.test.mjs) include `summaries use opaque links, deduplicate by trace GUID and omit text and configuration` and `a missing row preserves the session and revoked trace access clears it`. In the [offline suite](../../../v4/tests/offline-ui.py), `test_metadata_account_and_demo_views` verifies simulated visibility only. Review the detail projection in [dataverse.mjs](../../../v4/server/dataverse.mjs) for the two unmasked fields.

### Search checks

Pair the [server test](../../../v4/server/server.test.mjs) `typed queries reject extra fields, duplicate IDs, bad dates, zero GUIDs and windows over 24h` with the [core test](../../../v4/tests/core.test.js) `time, mode, version, status and duration must hold on one row`. For saved filters inspect the `save-view`, `apply-view` and `delete-view` actions in [app.js](../../../v4/src/app.js).

### Expansion checks

In the [engine suite](../../../v4/tests/engine.test.js), review `normalize IDs only for identity and keep reused IDs in different scopes separate` and `missing, malformed and all-zero correlations never form a shared investigation`. The [offline suite](../../../v4/tests/offline-ui.py) includes `test_matching_row_preserves_full_group_and_exception_navigation`. The [browser walkthrough](../../../v4/server/browser-smoke.mjs) reports `Passed partial expansion with a retained request match beyond the page limit.`

### Recovery checks

The [server tests](../../../v4/server/server.test.mjs) include `partial results and failed exception queries are visible without exposing errors` and `401 refresh and 429 backoff are bounded, long waits are reported`. The [engine test](../../../v4/tests/engine.test.js) `partial reads and unknown clock resolution block all inferred edges` protects the incomplete case. Continuation ownership and resume remain candidate tests.

### Caller checks

The [engine suite](../../../v4/tests/engine.test.js) includes `ambiguous callers and unseen parents remain unresolved` and `strict containment requires both gaps to exceed combined uncertainty`. The [core suite](../../../v4/tests/core.test.js) includes `all child executions must support the same caller and conflicts cannot add edges`, `reject every edge participating in self-links, cycles or conflicting reported identities` and `caller inference is off for live reads, imported files and incomplete pages`.

### Workspace checks

Review `test_splitter_keys_pointer_reset_and_transfer_to_inspector`, `test_keyboard_tabs_focus_mode_zoom_fit_and_theme` and `test_stacked_views_and_long_trace_lines` in the [offline suite](../../../v4/tests/offline-ui.py).

### Inspection checks

The [offline suite](../../../v4/tests/offline-ui.py) includes `test_matching_row_preserves_full_group_and_exception_navigation`. The [core test](../../../v4/tests/core.test.js) `live exception presence does not require loading a body or imply transaction success` verifies the distinction between recorded evidence and a business outcome.

### Link and bookmark checks

The [browser walkthrough](../../../v4/server/browser-smoke.mjs) reports `Passed sign-in, request search, correlation expansion, escaped text and deep link.` and `Passed in-tab bookmark, saved note, fresh read and execution selection.` Inspect `runQuery` in [connector.js](../../../v4/src/connector.js) and the `compare` dialog in [views.js](../../../v4/src/views.js) for the remaining limitations.

### Report checks

The [offline suite](../../../v4/tests/offline-ui.py) includes `test_timing_evidence_path_and_report_scope`. The [engine suite](../../../v4/tests/engine.test.js) includes `one relevant match expands to the full stock investigation without double-counting time` and `exception evidence handles summary-only, blank body, and incomplete projections`.

### Offline checks

Review `test_import_content_safety_and_export` in the [offline suite](../../../v4/tests/offline-ui.py) and `untrusted exports preserve literal text, never honor imported graph claims, and respect redaction` in the [core suite](../../../v4/tests/core.test.js).

## Support review prompts

Use synthetic examples only. Record each answer with its scenario tag, expected outcome, observed result, disagreement, decision owner and next action. Do not attach diagnostic text or account identifiers.

1. **Offline safety · @H01.** Import the duplicate and literal markup fixture with network blocked. Can support explain the partial warning, which export contains text and why an external link must remain unused?
2. **Caller uncertainty · @C03 @C05 @H07.** In Contoso UAT open Order pricing. Can the reviewer identify both possible callers of CalculateTax and explain why hiding one cannot establish a parent? Repeat with uncalibrated timing.
3. **Handoff · @C01 @C06 @C07.** Find ValidateAllocation. Can the reviewer explain one match, four executions, three requests, three exceptions, 390 ms of cumulative work and a 225 ms observed window without claiming three independent incidents?
4. **Confidentiality · @H02 @H03 @H09 @H13.** What may remain visible after losing detail permission alone? What must disappear after losing organization access, changing accounts or opening an invalid link? Confirm that exposing raw fields or selecting a substitute record is unacceptable.
5. **Scope · @H04 @H06 @H15.** Can the reviewer distinguish a local filter from a source query, Retry from Resume and the 24 matched catalog rows from the 25 expanded executions? Which warning or label is missing?

## Pending decisions

Support must confirm the handoff and uncertainty examples. Product must confirm priorities, resolve any disputed outcome and assign a follow-up to each open gap in the [backlog](../backlog.csv). Engineering and security must confirm the boundaries for T03, especially session generation, single-field masking and uncalibrated timing. Keep T02 open until the human review is recorded. G0 requires a separate product and engineering decision.
