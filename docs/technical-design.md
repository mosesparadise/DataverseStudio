# Dataverse Studio v4 technical design

**Trace Explorer engineering baseline and hosted architecture**

Preserve the v4 investigation model and correlation engine while moving identity, authorization and sensitive field handling into a hosted service. The first hosted release reads Dataverse Online on behalf of the investigator. Each investigation belongs to one verified organization.

### Implementation decisions

| Decision | v4 reference and hosted direction |
| --- | --- |
| Client | v4 builds one HTML file from plain JavaScript and CSS. Use React, TypeScript and Fluent UI for the responsive web client. Retain v4 keyboard and layout behavior. |
| Service | The local Node.js 22+ connector uses MSAL Node. Target a same-origin ASP.NET Core service on .NET 10 LTS with Microsoft.Identity.Web. Preserve delegated reads. |
| Hosting | Use an [external Linux VPS](../specs/001-trace-explorer/phase-1/hosting.md). Caddy terminates HTTPS and proxies to the application on a private port. Docker Compose manages the services. |
| Identity | Both designs support explicit environment profiles. Verify the first two sandboxes in one approved directory. Require independent approval and isolation evidence for each added directory. |
| Analysis | Keep the existing JavaScript engine as the reference. Place graph construction behind a typed worker interface and check equivalence before replacing any implementation. |
| Storage | Keep traces transient. Use encrypted short-lived session state for tokens and cursors. Persist personal filter definitions only under a separate owner policy. |

### Scope and evidence

Sections 1 to 12 describe the hosted target with explicit v4 implementation notes. Section 13 describes the local package. Sections 14 and 15 cover verification and the draft service contract. [G0 approval](../specs/001-trace-explorer/phase-0/README.md#decision-log) on 2026-12-29 established this stack as the implementation baseline. The v4 application continues to run independently.

No plug-in changes, Azure Monitor account or telemetry collector are required. Sovereign clouds, on-premises deployments, automatic directory onboarding, administrative writes and historical collection need separate designs.

## 1. Hosted system and trust boundaries

![The browser uses an ASP.NET Core API for authorization, delegated reads and optional Azure Monitor access. The browser worker owns correlation.](images/studio-architecture.svg)

The solid paths form the hosted release. Azure Monitor is optional. The service on the external Linux VPS serves the web client and API from one HTTPS origin. Trust forwarded headers only from the configured reverse proxy. A browser session identifies the user. Delegated access tokens remain in the service.

### Responsibilities

The Studio shell owns navigation, identity and connection changes. Trace Explorer owns searches, inspection and the selected execution. A pure correlation module derives request groups, timing metrics and candidate links. A bounded worker keeps expensive calculations off the rendering thread.

The API enforces policy on every read, including reads made by a link. It validates the environment, selects fields and masks sensitive content before returning it. The session cache stores short-lived authorization state and paging references. Operational telemetry receives counts and latency, without diagnostic payloads.

## 2. Environment catalog and session state

**ENV-01 and ENV-02.** Resolve an approved profile key on the server. Verify the actual Dataverse OrganizationId before assigning scope. A Power Platform environment ID, a display label or a copied URL cannot replace that check.

### Profile resolution

The local connector reads configuration at startup. Each environment can override the default directory, registration and credential variable name. The multi-tenant template is in `v4/server/environments.multi-tenant.example.json`. The following abbreviated profile uses fictional values.

```json
{
  "key": "sales-uat", "name": "Sales UAT", "type": "Sandbox",
  "url": "https://salesuat.crm4.dynamics.com",
  "organizationId": "44444444-4444-4444-8444-444444444444",
  "tenantId": "11111111-1111-4111-8111-111111111111",
  "clientId": "22222222-2222-4222-8222-222222222222",
  "secretEnv": "STUDIO_SALES_CLIENT_SECRET"
}
```

Validate unique keys, HTTPS organization origins, nonzero GUIDs and credential references. Reject credentials in URLs, unexpected paths, ports, redirects and unapproved hosts. The local picker can list configured targets before sign-in. The hosted catalog must first authenticate the operator and return only allowed profiles.

### Connection state machine

| State | Transition and invariant |
| --- | --- |
| Disconnected | Browsing approved profiles is allowed. Live trace reads are blocked. |
| Connecting | Select a profile, increment the session generation, cancel reads and clear all old investigation and worker state. Show the target before sign-in. |
| Verifying | Verify tenant, signed-in account, organization and read access. A failed check returns to the picker with an explanation. |
| Connected | Scope reads and cursors to tenant, account, organization and generation. Show identity and production designation throughout navigation. |
| Revoked or expired | Clear the active investigation and close pending reads. Require a fresh connection. Broadcast invalidation to other tabs. |

Check generation on both sides of each asynchronous boundary. A response from an obsolete generation cannot update the interface, even if cancellation arrived late. Browser history restores identifiers only after access checks.

## 3. Authentication and authorization

**Requirements ENV-01 and SEC-01.** Use a confidential web application and the Microsoft identity platform [authorization code flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow) with PKCE. Register exact redirect URIs. Configure the delegated Dynamics CRM user_impersonation permission and required consent. Avoid shared service identities for investigative reads.

### Connection handshake

1. Accept a same-origin, anti-forgery protected POST with an approved key. Bind state, nonce, challenge verifier, intended profile and expiry to a new server session.
2. Redirect to the tenant's Entra authority. Redeem the returned code once. Verify state, nonce, tenant and account. Acquire a delegated token for the configured Dataverse resource.
3. Call `GET /api/data/v9.2/WhoAmI`. Compare OrganizationId with the profile and bind UserId to the session. Deny a mismatch before querying trace data.
4. Probe `plugintracelogs?$select=plugintracelogid&$top=1`. A successful empty response means the query ran. Separately read the current organization tracing setting if permitted.
5. Rotate the cookie, issue a fresh anti-forgery token and return the verified profile. The server reevaluates capabilities on subsequent calls.

### Policy enforcement

Require the user's Dataverse Read privilege on Plug-in Trace Log plus application permission to investigate. Gate masked detail, raw reveal and registration lookup independently. A denied enrichment must not close an otherwise authorized investigation. Loss of trace access invalidates every loaded row and detail.

Use Secure, HttpOnly cookies with SameSite settings compatible with the identity callback. In the hosted version use Microsoft.Identity.Web, a managed certificate and protected server-side token caching. Keep the Entra client certificate independent of the Caddy site certificate. Deliver private key material through a secret manager or a restricted, read-only mount on encrypted storage. Bind tokens to their account and resource. Discard them at sign-out or expiry. Reject links that attempt to set the authority or destination URL.


### Session changes in v4

A fresh login creates an isolated MSAL cache. The account picker appears even for the same profile. A switch rotates session state, cancels reads and notifies other tabs through BroadcastChannel. Live tabs share a cookie. The sign-in challenge lasts five minutes, verification has a 30-second budget and the session has a one-hour lifetime.

The client sends X-Studio-Session with the current anti-forgery value. A stale value fails, but the adapter accepts an omitted header. For hosting, require a session generation on every read, independent of anti-forgery protection. Recheck it before returning data, clear the UI on expiry and repeat verification after any directory or account change.

## 4. Dataverse fields and source limits

**Requirements FND-01, TRC-01 and INS-01.** Read the v9.2 Web API entity set plugintracelogs. Confirm metadata and option values in the target organization before rollout. The [Microsoft-generated entity](https://github.com/microsoft/PowerApps-Samples/blob/81d1364ff6ac4d4f94ba2719d308efc31995059e/dataverse/orgsvc/CSharp/MyOrganizationSdkTypes.cs#L114825-L115175) and [option sets](https://github.com/microsoft/PowerApps-Samples/blob/81d1364ff6ac4d4f94ba2719d308efc31995059e/dataverse/orgsvc/CSharp/EarlyBoundEntityOperations/EarlyBoundEntityOperations/Helper-Code/OptionSets.cs#L9810-L9833) provide a baseline.

| Selected logical fields | Model and constraints |
| --- | --- |
| plugintracelogid, createdon | Required row GUID and UTC creation time. Deduplicate by row ID inside the verified organization. Use creation time for recent searches. |
| correlationid, requestid | Nullable GUIDs. Correlation connects requests, and one request can have many steps. Ignore all-zero identifiers as keys. |
| typename, pluginstepid, messagename, primaryentity | Plug-in class, step GUID, SDK message and table name. These do not establish record ID, caller or stage. |
| depth, mode, operationtype | Preserve null and unknown values. Mode 0 is synchronous, 1 asynchronous. Code type 1 indicates plug-in and 2 workflow activity. |
| performanceexecutionstarttime, performanceexecutionduration | Execution instant and milliseconds. Retain precision. Zero, missing and invalid durations have different rendering rules. |
| performanceconstructorstarttime, performanceconstructorduration | The adapter retrieves both. v4 drops them during normalization. Preserve separately in the hosted detail model. |
| messageblock, exceptiondetails | Sensitive text. Fetch on demand. Exclude configuration, secureconfiguration and profile from all projections. |

### What the source cannot prove

The [SDK execution context](https://www.nuget.org/packages/Microsoft.CrmSdk.CoreAssemblies/9.0.2.60) distinguishes correlation, request and asynchronous operation identifiers. The native trace table does not supply a parent execution ID or a transaction outcome. Current registration metadata cannot prove the historical stage.

[Trace lifecycle guidance](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/logging-tracing) describes buffered trace output, about 10 KB of retained message text and daily cleanup targeting rows older than 24 hours. Rows may survive rollback. Verify local settings and retention. There is no guaranteed history window.


**Coverage rule.** Display the setting observed at sign-in as Off, Exceptions, All or Unknown, with observation time in the hosted client. Denial of this optional read leaves permitted traces available. No setting can prove the coverage of an earlier time interval. Keep operation type separate from the SDK message and from any optional system job identity.

## 5. Current query and transport contracts

**Requirements FND-01 and FND-02.** The prototype exposes the following same-origin contract. The hosted API should version these routes, add typed filters and return pages as they arrive. Keep the Dataverse query builder private to the service.

| Route | Input and response |
| --- | --- |
| GET /api/environments | Return configured profiles, activeKey, user, setting and csrf. Expose optional tenant labels without secret values. |
| POST /auth/connect | Accept key and csrf as form fields. Begin the Entra flow. The callback validates the selected organization. |
| GET /api/{key}/traces | Accept from and to in UTC or one GUID parameter named correlationid, requestid or plugintracelogid. Return rows, complete and optional warning. |
| GET /api/{key}/traces/{id} | Read one trace. The adapter validates row ID. The client checks row and correlation. The response contains both unmasked text fields. |
| POST /auth/logout | Verify csrf, terminate the Studio session and clear its cookie. The Microsoft browser session may remain active. |

### Query example

The following abbreviated projection shows the shape of a group lookup. Join wrapped lines before sending the request. Include the remaining summary fields from section 4 in the working projection.

```http
GET /api/data/v9.2/plugintracelogs?
  $select=plugintracelogid,correlationid,requestid,depth,typename
  &$filter=correlationid eq c87dd1f8-2da3-4a71-a276-da5d1151a640
  &$orderby=createdon desc,plugintracelogid asc
Prefer: odata.maxpagesize=250
```

Recent queries use createdon greater than or equal to the UTC start and less than the end. Reject intervals with nonpositive duration or a range over 24 hours. Parse GUIDs before constructing literals. For future server filters accept only approved operators and columns. Double embedded apostrophes in string literals and encode the assembled expression once. Keep URLs out of request logs.


**Input rules.** The live default is one hour, with presets of 15 minutes, one hour, six hours and 24 hours. Select either a UTC interval or exactly one nonzero GUID. The local service does not push other search predicates to the source. Demo filters use execution start with a creation fallback over 24 hours initially. Imported data opens without a time filter.

## 6. Paging and partial evidence

**Requirements NFR-02 and TRC-01.** Use a deterministic order with the row ID as the final tie-breaker. Follow the [opaque Dataverse continuation](https://github.com/microsoft/PowerApps-Samples/blob/81d1364ff6ac4d4f94ba2719d308efc31995059e/dataverse/webapi/JS/SPASample/src/scripts/DataverseWebAPI.js#L453-L490) without rewriting its query. Check the original HTTPS origin and entity path before attaching credentials. Reject unexpected redirects.

### Two independent reads

The summary projection excludes text. A second query selects only IDs with exceptiondetails ne null using the same scope. Mark matching IDs present. Mark unmatched IDs absent only after a complete, consistent exception read. If the filter fails or the observations disagree, keep uncertain values unknown. A blank field may still be non-null.

A paging completion flag describes the read. Capture coverage remains unknown. Refresh can return a different set because rows arrive and expire during paging. Preserve the selected hit on a capped expansion and withhold inference while the set is incomplete.

| Condition | Required behavior |
| --- | --- |
| More pages | Read each chain sequentially and deduplicate by ID. Preserve the page preference. Process at most two concurrent reads per user session initially. |
| 429 or transient response | Honor Retry-After. Use bounded exponential backoff with jitter when no delay is provided. Surface longer waits. Cancel on a user request or a connection change. |
| 401, 403 or 404 | Renew authentication once on 401. Invalidate revoked access. If a row expired, discard its unavailable text and offer refresh. |
| Limit or interruption | Mark partial results. Suppress inferred callers and population percentiles. Show progress and a resumable read in the hosted release. |

The hosted service stores each opaque continuation behind a short-lived cursor bound to user, organization, query, projection and generation. Expired cursors start a fresh read. The local adapter supports restarting, with no resume cursor.


### Local read limits

The browser gets a bounded batch. The service requests 250 rows per page, processes up to 2,000 source rows before deduplication or 24 pages per projection, and permits two concurrent reads per session. Each upstream response is capped at 4 MiB decoded. Dataverse reads have a 45-second budget. Refresh once on 401. For 429, 502, 503 and 504, retry up to twice for short waits and surface delays over three seconds.

The response flag `complete` covers the summary read. For nonempty summaries, the subsequent ID query yields `hasexception` of true, false or null. A partial or inconsistent ID set leaves unmatched rows unknown. A failure of this secondary read cannot be reported as zero exceptions. A revoked identity invalidates both reads.

## 7. Normalization and correlation

**Requirements TRC-01 and TRC-02.** The shared engine accepts raw Dataverse-shaped rows. Treat every source row as immutable. Normalize GUID case and braces before identity comparisons. A group has exactly one organization scope and one valid correlation ID or one isolated row key.

### Investigation construction

1. Capture the IDs of matching search rows and the selection. Reuse a matching exact correlation read. Otherwise query that correlation without the original search filters.
2. Deduplicate by row ID. Never collapse different IDs merely because the step, request, class, start or duration matches. Reject missing live row keys. For imports, retain usable keyless records under distinct local IDs and mark the read partial.
3. Partition the expanded set by correlation. Reject an unexpected group. Isolate null, malformed and zero correlation IDs by trace ID. An exact request search can produce several independent investigations.
4. Within each request, partition by message, primary table, mode and depth. Flag incompatible contexts and withhold caller links. An unknown request stays separate. Keep the message and table visible for each step. Operation type describes the code category.
5. Sort by execution start, depth, creation instant and stable row ID. Place untimed rows last. Sort order alone never contributes a caller edge.

### Engine interface

```text
group(rows, scope) -> [{key, id, rows}]
analyze(groupRows, {complete, uncertaintyMs})
  -> {rows, relations, metrics}
relations[rowId] -> {kind, parentId, candidates, reason}
metrics -> {count, requests, maxDepth, startMs, endMs, spanMs,
  timed, longestMs, exceptions, knownExceptions, unknownExceptions}
```

A link points to identifiers only. Retain the selected row key across Waterfall, Operation tree and Executions. The visible view may change ordering or hide rows. The analysis always operates on the full expanded group. Changing a search filter cannot create stronger caller evidence.

In production, return a monotonically increasing analysis version with each worker result. Discard older results after refresh, switch or sign-out.


### Graph construction in v4

`src/core.js` validates source boundaries and maps normalized identities to temporary engine aliases. It restores original IDs after analysis. The evidence-graph/4.0 projection produces operations, rows, accepted edges, metrics and reasons. The UI never displays an alias. Each compatible execution remains a peer under its request context.

Pin original matching row IDs during a capped expansion and mark the combined result partial. If a fresh complete read no longer contains a hit, disclose the discrepancy. In the hosted client keep an unavailable selection empty until the user explicitly picks another execution.

## 8. Caller evidence and timing

**Requirement TRC-02.** Depth is an observed nesting level. It cannot identify which peer issued a nested operation. A native trace relationship is at most an inference. Callers must be synchronous, in the same investigation and exactly one level above the child.

### Conservative decision procedure

```text
for each execution x:
  if retrieval incomplete or correlation unusable: leave unlinked
  if x is async, top level or missing mode or depth: explain and stop for x
  candidates = depth(x) - 1 in this group, excluding known async
  discard candidates ruled out by reliable time boundaries
  if no candidates: show missing context
  if several candidates: show alternatives without picking one
  if sole candidate is sync and precise containment holds: mark inferred
  otherwise: show insufficient evidence
```

Represent each interval as start to start plus duration. For inference require a precise start, a positive duration and a calibrated uncertainty for both rows. The caller must start earlier and end later by more than the combined boundary uncertainty. Equal endpoints and missing timestamps cannot establish containment. A possible caller of unknown mode can block inference.

The engine requires at least three fractional digits and applies a floor of 1 ms to each usable row’s uncertainty. Calibrated fixtures use 1 ms. Live and imported reads supply no verified bound. They never draw an inferred caller. Enable inference per organization only after comparing recorded times with controlled nested operations. A known correlation always remains inspectable regardless of timing quality.

### Operation level decisions

Every member of a child operation must support the same inferred caller. A competing candidate, unknown mode or unusable timestamp can block the entire edge. A trusted explicit parent claim takes precedence only after membership and consistency checks. Reject conflicting claims, missing parents, self-links and cycles. Preserve the rows with their rejection reasons.

v4 explicit parent and dependency links come from bundled instrumentation. Imported graph claims are ignored. Keep asynchronous executions distinguishable. A trusted spawn relation conveys identity without synchronous containment.

### Scale and failure behavior

Construct a sorted interval index for each depth with the latest end in each subtree. Prune subtrees that cannot overlap the required envelope. Building indexes costs O(n log n). A query can still scan many peers. Cap the list at 20 alternatives and retain the ambiguity flag. Inferred edges strictly decrease depth when followed toward the caller.

Distinct retry IDs remain distinct. Never join across correlations by timestamp, depth or a shared step.

## 9. Investigation interaction and inspection

**UX-01, INS-01 and INS-02.** Selecting Warehouse.ValidateAllocation in Contoso UAT returns one hit. The v4 focus view shows four executions in three requests and labels both proposed callers as inferred. Only the selected execution carries the match badge.

![The v4 evidence tab links ReserveStock and RecalculateAvailability to the selected ValidateAllocation row with two inferred edges.](../v4/images/call-path.png)

The two order steps are peers. ReserveStock runs from 25 to 225 ms. The stock update runs from 55 to 195 ms, and the allocation from 100 to 130 ms. Both margins exceed the combined 2 ms tolerance. Trusted live timing would require separate calibration.

Trace messages and Exception each trigger a fresh live read. Abort prior reads on selection changes. Validate row, expected group and generation before rendering literal text. Keep Context, Evidence and recorded Events separate. Navigate exceptions by descending depth and then start time. This ordering makes no causal claim.

## 10. Reporting and interaction contracts

**FND-02, WRK-01 and REP-01.** Separate the query snapshot from the selected investigation. The report operates on matching rows in the snapshot. Expansion may load more rows, but it cannot increase the report's sample size. Preserve the original filters and interval for a return from a report pivot.

| Measure | Calculation and caveat |
| --- | --- |
| Trace and request count | Count distinct trace IDs and distinct valid request IDs separately. Count isolated rows separately from known correlation GUIDs. |
| Exception evidence | Count known non-null exception fields and affected distinct correlations. Report unknowns separately. A single issue can surface in several rows. |
| Observed window | For rows with valid start and nonnegative duration, subtract earliest start from latest end. Show timed row count. A zero duration is a point. Unknown starts have no bar. |
| Duration | Group by class, step, message, primary table and mode. Exclude null and invalid durations. Show maximum, sample size and nearest-rank median. Use sorted position ceil(0.95 × n) for p95 only when n is at least 20. |

Never derive transaction success rates from missing text or an exception-only capture period. Withhold population percentiles for partial row reads. Exclude constructor time from the execution bar. An observed window may include idle gaps. In the order example, 390 ms of cumulative execution occupies a 225 ms window. The longest execution lasts 200 ms.

### Populations in v4

Explorer KPIs use matching rows. Analytics uses all loaded rows for the current demo environment or the last connected query. Correlation expansion remains independent. For the hosted product, carry a snapshot reference and original predicate into a report drill-down. Label local refinement separately. Compare only groups in one authorized scope and indicate incomplete sides.

The [hosted report and independent reference](../specs/001-trace-explorer/phase-5/t24.md) keep the submitted query and search snapshot separate from the expansion. Opening matches selects a local subset of the original hits. Returning restores the interval, measure, sort and focus. A new search replaces the report. The independent `Studio:EnableAnalytics` switch does not grant any extra data access.

Trend lines use 16 equal UTC buckets based on execution start with creation as fallback. Count distinct known IDs within each bucket. A group can occur in several buckets. Compute the period total directly. For stock, merge complete overlapping intervals to obtain 220 ms of covered time. Subtract from the 225 ms window to obtain 5 ms uncovered.

### Filter lifecycle

A named view is a template for a new query. Recompute relative dates when opening it. Preserve absolute dates for a custom window. Save only allowlisted criteria, name and owner scope. Demo views can persist across sample accounts. [T23 connected bookmarks and notes](../specs/001-trace-explorer/phase-5/t23.md) are confined to tab memory until reload or session change. A bookmark holds an alias, organization, execution and optional group ID, a display label and an optional private note. No note crosses an API boundary. The `bookmarks` switch is independent of sharing. For comparison, read and verify both groups sequentially within one generation, then publish the pair together. Reopening performs a fresh lookup. Hosted personal views need owner authorization, deletion and schema migration.

## 11. Privacy and operational controls

**SEC-01 and OPS-01.** Treat traces as sensitive and untrusted. The production service controls fields and roles. Browser rendering alone cannot prevent a reader from inspecting fields already delivered to it. Provide a separate capability for raw reveal and require an audit entry before returning protected content.

| Exposure | Hosted control and verification |
| --- | --- |
| Diagnostic text | Apply server-side masking and size limits. Display as escaped plain text. Disable automatic links and HTML rendering. Test markup, credentials and personal information with synthetic values. |
| Misrouted request | Resolve only approved keys. Verify origin, expected organization, delegated identity and generation. Recheck mismatched links, revoked roles and stale tabs. |
| Persistent copies | Set no-store. Exclude API responses from service workers, browser storage, crash dumps, analytics and support logs. Clear sensitive state on expiry and navigation. |
| Cross-site request | Use anti-forgery tokens, origin checks, a restrictive content policy, frame denial, exact redirect URIs and HTTPS. Remove application identifiers from outbound referrers. |
| Sharing | Place only approved aliases and GUIDs in the fragment. Confirm destination before switching. Warn that identifiers may be sensitive. Do not ship raw data in the link. |

### Diagnostics and audit

Record duration buckets, page count, result count, status class, rate limiting and cancellation. Use a generated diagnostic reference. Exclude full URLs, access tokens, GUID filters, traces and exception stacks. Record privileged reveals separately with identity, environment, action, time and decision. Define access and retention with the data owner.

If unauthorized exposure is suspected, disable reveal and affected profiles, invalidate sessions and preserve authorized audit evidence. Investigate under the organization's incident process before re-enabling access. Direct Dataverse permissions remain a separate administrative responsibility.


### Offline files

For LAB-01, accept native arrays, OData value lists and Studio records within 5 MiB and 5,000 rows. Reject oversized files, isolate data by source and supplied organization, and never fetch an imported continuation. Keep payloads in memory. Warn about unmasked JSON exports and neutralize formula-like CSV values. File import and diagnostic export stay out of hosted pilot routes.

## 12. Performance and accessible delivery

**NFR-01, NFR-02, UX-01 and OPS-01.** Measure p95 over at least 100 warm runs on representative sandbox data. Capture network, normalization, correlation and rendering time separately. Label rate-limited runs and compare them independently.

| Hosted objective | Engineering approach |
| --- | --- |
| First 250 rows in 3 seconds | Push validated filters to Dataverse. Project summary columns only. Return a first page before reading optional metadata or the entire exception index. |
| 1,000-row investigation in 5 seconds | Follow bounded pages, deduplicate incrementally, move analysis to a worker and virtualize the visible rows. Show progress before complete inference is possible. |
| Local selection in 200 ms | Keep normalized rows indexed by ID. Reuse analysis across tabs. Load detail separately with cancellation and an explicit loading state. |

### Accessible operation

Use native controls, visible focus and a textual row equivalent for every bar. Include mode, depth, relative start, duration and exception state in the accessible name. Announce selection and paging changes. Test a keyboard-only investigation, a screen reader and 200 percent zoom. Stack the inspector on narrow displays and preserve the selected execution through each view change.

### Release and rollback

Deploy the client and API together as one versioned, non-root application container behind Caddy on the external Linux VPS. Use separate registrations, catalog settings and credentials for development, test and production. Version the configuration schema and keep real settings and keys outside the image and repository. Run engine, adapter, browser, accessibility and sandbox suites on an isolated staging instance before routing users to a release candidate.

Start with an approved sandbox audience. Compare against an independent authorized read. Monitor policy denials, partial queries, throttling and failure rate of Studio reads. Disable inference or reveal independently if needed. Restore the previous compatible image and configuration as a unit. Invalidate obsolete sessions and cursors. Recheck both permitted and denied identities. Disable the service if recovery cannot be verified. No business data migration is involved.


### State ownership

Keep query results, matching IDs, expanded graph, selected node and selected detail in separate stores. Key each by session generation and request revision. Changing list width, graph height, labels, zoom or view must not rerun correlation. Preserve scroll, focus and keyboard order. Keep environment and account visible in focus mode. Use a Groups and Investigation switch at narrow widths. Preserve a text equivalent when the timeline is unavailable.

## 13. Running the v4 reference

Open `v4/Dataverse-Studio-v4.html` for offline data. The bundle embeds the same engine used for connected reads. The sample contains seven environments in four fictional tenants, 15 guided scenarios and 10,277 executions. Sample metadata-only accounts illustrate display choices. A locally generated dependency span does not imply Dataverse supplied a dependency record.

| Module | Responsibility in the current package |
| --- | --- |
| build.mjs | Assemble JavaScript and CSS into one portable HTML file. |
| src/engine.js and core.js | Preserve original analysis, normalize rows, construct the graph, import and export local records. |
| src/data.js and workspace.js | Generate fixtures and model simulated environments, accounts and access previews. |
| src/views.js, insights.js and layout.js | Render investigation modes, metrics, comparison, controls and responsive panels. |
| src/app.js and connector.js | Hold UI selection, query state and short-lived connected data. Dispatch session changes and detail reads. |
| server/auth.mjs, server.mjs and dataverse.mjs | Resolve profiles, verify identity, protect the session and build read-only queries. |

### Connect an approved development sandbox

1. Follow `v4/server/README.md`. Configure each approved Entra web registration with the exact callback `http://localhost:4317/auth/callback` and delegated Dynamics CRM access. Confirm consent and trace privileges.
2. Copy a single or multiple directory example to `environments.local.json` in that folder. Supply secret values through the named server environment variables. Never put secrets in JSON, HTML or source control.
3. From `v4/server` use Node.js 22 or later, run `npm ci` and `npm start`, then open `http://localhost:4317`. Sign in, confirm the organization and account, and reconcile a known test operation. Disconnect when finished.

The loopback service is for one operator on a trusted machine. Do not publish it as a shared server. Both raw fields may contain sensitive information. Restrict use to approved data and identities. No production authorization can be inferred from a simulated test.

## 14. Verification and change control

**Verified reference.** The rebuilt v4 HTML matched the distributed file. Client tests passed 25 cases, the service passed 15, and the offline browser suite passed seven. The additional browser walkthrough passed with 66 simulated Dataverse reads. Those reads are test traffic. Real sign-in, permissions, performance and accessibility remain unverified.

| Requirement | Executable evidence and remaining gate |
| --- | --- |
| ENV-01, ENV-02 | Adapter and browser tests cover profile checks, switch and expiry. Verify actual tenant consent and two approved organizations, including a role with denied access. |
| SEC-01 | Check field projections, cookie and origin controls, text escaping and revoked access. Review hosted masking and audit separately with security. |
| FND-01, FND-02 | Exercise exact IDs, time ranges, search filters and view isolation. Verify server filters against independent Dataverse reads. |
| TRC-01, TRC-02 | Replay the four-row case, competing parents, coarse times, paging and asynchronous work. Compare inferred links to known callers in a sandbox before enabling them. |
| INS-01, INS-02 | Switch selection during a read, reload an authorized link and reject mismatched, expired or inaccessible targets. Review hosted role restrictions. |
| WRK-01, REP-01 | Reconcile sample counts, p95 suppression, nested intervals and filter-preserving report pivots. Confirm unknown evidence remains visible. |
| NFR-01, NFR-02 and UX-01 | Run keyboard, screen reader and zoom checks. Measure latency and test long delays, partial pages, cancellation and resume on the hosted candidate. |
| LAB-01, OPS-01 | Retest offline imports without network. Rehearse feature shutdown, incident handling, rollback and session invalidation before pilot entry. |

### Release record

Trace each change from the product requirement to an approved example, contract, failing test, implementation and evidence tied to a build. The SDD plan and verification ledger in `specs/001-trace-explorer` identify the responsible roles and open gates.

### Future integrations

For controlled plug-ins, add an opaque invocation ID and explicit parent marker through a supported contract. Record the same ID in optional Application Insights telemetry. Reject ambiguous, conflicting and cyclic markers. Require separately authorized Azure Monitor access. Verify mapping experimentally before joining identifiers across sources.

A longer investigation horizon requires an approved telemetry export or collector with separate retention, deletion, access and cost controls. Never promise historical recovery of traces already removed from the source.

## 15. Hosted API contract

The hosted API uses HTTPS and a versioned prefix of `/api/v1`. Use [the hosted OpenAPI contract](../specs/001-trace-explorer/contracts/README.md) as the implementation baseline. Candidate behavior requires separate verification. Keep the v4 local endpoints in section 5 available as a compatibility reference. Require the active cookie, allowed origin and a generation value on every scoped read. Protect all POST operations against cross-site requests.

| Endpoint | Request and result |
| --- | --- |
| GET /session | Return verified account label, allowed profile aliases, active scope, generation, capabilities, expiry and observed logging setting. Keep tokens private. |
| POST /connections | Accept an approved profile key, invalidate the old generation and initiate sign-in. Verify each callback and replace the cookie. |
| POST /views | Optional private template commands. Authorize the current owner scope on each request and issue a new search on open. |
| POST /searches | Accept one typed ID or a UTC interval with allowlisted predicates. Return the first page and a search reference scoped to the caller. |
| POST /investigations | Accept search reference and hit ID. Resolve the correlation within that scope. Start a new query without the original filters, or return the isolated row. |
| POST /pages | Accept one opaque cursor. Replay the bound continuation and return a new page, progress, warnings and a replacement cursor when appropriate. |
| POST /details | Accept investigation reference, row ID and field. Check membership and current capability. Return masked text, field state and a diagnostic reference. |
| POST /disconnect | Cancel active reads, evict credentials and cursors, revoke the generation and notify every active tab. |

### Response and failure semantics

A page carries generation, request revision, read reference, rows, next cursor, retrieval state, exception classification state, observation time and warnings. Distinguish empty, loading, partial and complete. Capture coverage is independent. A cursor binds tenant, account, organization, query digest, projection, generation and expiry. A recorded selection cannot override these bindings.

Return a stable error code, retry delay where applicable and a diagnostic reference. Use 400 for invalid criteria, 401 for expired login, 403 for denied capability, 404 for an unavailable selection, 409 for a stale revision, 410 for an expired cursor and 429 for throttling. Never echo the query URL or a diagnostic body in errors.

The hosted [T22 flow](../specs/001-trace-explorer/phase-5/t22.md) is gated by `Studio:EnableTraceLinks` and trace reads. A copied link resolves approved identifiers under the recipient’s own session. Capture an incoming same-origin fragment in memory, remove it from the current address and POST the closed target to `/api/v1/resolve`. Do not forward it through sign-in. Require an explicit choice of environment on mismatch. Revalidate the selected row at expansion and withhold the inspector until the group contains it. A missing row ends in an unavailable state with no replacement selection. Persisted view operations must verify ownership against the active tenant, user and organization on every read, update and deletion.
