# T03 · Trace Explorer architecture decisions

**Approved for implementation · 2026-12-29.** Product and Engineering accepted ADR-01 through ADR-06 in the [G0 decision](README.md#decision-log). ADR-01 adopts the external Linux VPS. Security and platform review of the implemented controls remains necessary. No decision here establishes sandbox access, a deployed API or a verified live caller.

The [technical design](../../../docs/technical-design.md) sets the target. The [v4 bundle](../../../v4/README.md) remains the executable reference. Use the [change template](../change-template.md) to supersede a decision, amend the affected examples and record compatibility and rollback.

## ADR-01 · Host a read-only web application

**LAB-01, SEC-01, UX-01, NFR-01, OPS-01 · T05, T13–T19**

Deploy a React, TypeScript and Fluent UI client with a same-origin ASP.NET Core API on .NET 10 LTS using Microsoft.Identity.Web. Use an [external Linux VPS](../phase-1/hosting.md) with Caddy terminating HTTPS and Docker Compose running the application on a private port. Use separate registrations, deployment settings and managed credentials per environment. Roll client and API back together and invalidate incompatible sessions and cursors.

A shared service lets the team enforce field access before delivery and update policy centrally. A desktop client making direct Dataverse requests would receive the sensitive fields before Studio could mask them. Hosting adds responsibility for session isolation, service monitoring and revocation.

Keep analysis in a bounded browser worker using the [v4 engine](../../../v4/src/engine.js) and [graph projection](../../../v4/src/core.js) as the behavioral reference. Leave the standalone HTML and loopback Node adapter available to trusted developers. Keep import and diagnostic export offline. The pilot has no write, registration change, raw reveal, historical collector or telemetry join.

**Verify** G1 deployment isolation and delegated access, G3 worker parity and keyboard workflow, then G4 performance, accessibility, shutdown and rollback.

## ADR-02 · Bind each session to one verified organization and identity

**ENV-01, ENV-02, SEC-01 · A01–A04, H02, H03 · T05–T08**

- Authenticate the operator before listing permitted profile aliases. Begin with two approved commercial Dataverse Online sandboxes in one directory. Additional directories require independent approval. The server resolves tenant, resource and expected organization from configuration. Reject caller-supplied origins, authorities and redirect destinations.
- Use delegated Dynamics CRM access through authorization code flow with PKCE, exact callback, single-use state and nonce. Verify tenant and account, compare `WhoAmI.OrganizationId` with the configured ID and bind `UserId`. Require a successful trace-ID probe. Empty success is valid. Observe tracing settings separately and mark them unknown on optional denial.
- Bind reads, detail, continuations and caches to tenant, account, delegated user, organization and session generation. Keep tokens and cursors in protected short-lived server storage. Rotate the Secure, HttpOnly session cookie after verification. Recheck capability and generation before work and before releasing data.
- Switching identity or profile revokes the previous generation before sign-in. Cancel outstanding work, clear rows, worker state, selection, detail and notes across tabs. Cancellation leaves the operator disconnected. Apply the same cleanup on expiry, sign-out or loss of trace access. Reject late replies even if cancellation fails.

Multiple active organizations in a shared cookie would make account switches ambiguous. v4 permits an omitted session header. Require independent generation and anti-forgery checks in the hosted contract. **G1 proof** includes same-profile account rotation during a delayed read, denied identities and missing or stale headers.

## ADR-03 · Separate summary, exception evidence and protected detail

**SEC-01, INS-01, FND-01, TRC-01 · H03, H09 · T08, T10, T15**

Read only the following logical fields from `/api/data/v9.2/plugintracelogs`. Verify metadata and option values in the sandbox.

| Projection | Dataverse fields and handling |
| --- | --- |
| Identity and creation | Require `plugintracelogid` and `createdon`. Normalize valid `correlationid` and `requestid`. Preserve unusable associations as unknown. |
| Context | `typename`, `pluginstepid`, `messagename`, `primaryentity`, `mode`, `depth`, `operationtype`. Keep SDK message and code category distinct. Never assume a historical stage or caller. |
| Timing | `performanceexecutionstarttime`, `performanceexecutionduration`. Preserve timestamp precision, nulls and zero durations. Keep `performanceconstructorstarttime` and `performanceconstructorduration` separate in detail. |
| Classification | Query only `plugintracelogid` with `exceptiondetails ne null` under the same scope. Mark matches true, unmatched rows false only after a complete consistent read, and all unresolved values unknown. |
| Detail | Fetch one of `messageblock` or `exceptiondetails` on demand. Recheck membership, selection and capability. Mask on the server, cap delivered text at 100,000 characters in the draft schema and report truncation. Render literal text. |

The [local adapter](../../../v4/server/dataverse.mjs) returns both unmasked bodies together. Hiding one in the UI would still expose both. A separate permission and request add latency while reducing disclosure. Fail closed on masking failure. A detail-only denial preserves authorized summaries. A missing row leaves the selection unavailable without substitution.

Exclude configuration, secure configuration and profiles from all projections. Use `no-store`. Exclude diagnostic bodies, credentials, query identifiers and URLs from persistent browser storage and operational logs. Retain only approved diagnostics such as count, duration, status class and generated reference. **Verify** direct denials and log hygiene at G1, then masked-field isolation, literal text and stale replies at G3.

## ADR-04 · Preserve correlation and conservative caller evidence

**TRC-01, TRC-02, REP-01 · C01–C09, H05–H07 · T11–T13, T16**

1. Preserve the original matching IDs and report population. Expand an authorized hit by correlation without the original window or predicates. Deduplicate by normalized trace GUID inside verified scope. Keep retries with distinct IDs. Isolate missing, zero or malformed correlations by trace ID.
2. Group by request and compatible message, table, mode and depth. Separate unknown requests. Keep same-context steps as peers. Flag incompatible contexts and withhold caller links. Analyze the full expansion regardless of display filters.
3. **Disable live inference by default.** Require an independently verified uncertainty bound per organization from controlled nested operations before enabling it. Imported timing remains uncalibrated. Native trace rows have no parent execution ID. Ordering and depth alone cannot identify a caller.
4. For a complete group, consider a synchronous child at depth greater than one and candidates exactly one level above it. Exclude known asynchronous callers. An unknown mode or unusable timing can leave a competitor in contention. Require one synchronous candidate with positive durations and zoned start times precise to at least three fractional digits for both rows.
5. Require both containment margins to **exceed** the sum of the two uncertainties, each floored at 1 ms. With the calibrated 1 ms fixture, a margin of exactly 2 ms fails. Every execution in the child operation must agree on that caller. Label the edge inferred. Otherwise retain reasons and alternatives, showing at most 20 candidates without removing ambiguity.

Trusted synthetic parent claims take precedence only after membership, consistency, self-link and cycle checks. A recorded asynchronous spawn is distinct from synchronous containment. Ignore imported claims. **G3 proof** compares the calibrated four-row example with two inferred links against the same uncalibrated rows with none. Both preserve the same four executions and three requests.

## ADR-05 · Bound reads and expose incomplete evidence

**FND-01, TRC-01, NFR-02, REP-01 · A05–A06, H04–H06, H15 · T09–T12**

Start with the [local read limits](../../../docs/technical-design.md#local-read-limits) as initial hosted defaults. Unlimited paging could monopolize the session. An invisible cap would make an incomplete graph appear conclusive.

| Control | Initial behavior |
| --- | --- |
| Criteria | Default to the last hour. Use a positive UTC creation interval `[from,to)` up to 24 hours with same-row predicates, or one exact nonzero trace, request or correlation GUID independent of time. |
| Paging | Order by creation descending then trace ID ascending. Prefer 250 rows per upstream page. Follow each chain sequentially. Check HTTPS origin and entity path before replaying the opaque continuation unchanged. Reject redirects. |
| Budgets | At most two concurrent reads per session. Cap each decoded upstream response at 4 MiB. Start with a 45-second active read budget. Per projection, stop at 2,000 source rows before deduplication or 24 upstream pages, whichever comes first. Preserve counts across continuation. |
| Recovery | Refresh once on 401. Retry 429, 502, 503 and 504 up to twice for delays of at most three seconds within budget. Honor Retry-After, otherwise back off with jitter. Surface longer waits. Allow cancellation. |

Pin the hit when expansion is interrupted. Mark unfinished retrieval partial, suppress inferred links and population percentiles, and offer resume only with a valid cursor. A hard cap requires a narrower search or an explicit restart. Distinguish summary completion from exception completeness, source capture and transaction outcome. A successful read proves none of the latter three.

**Before T10** engineering and platform must agree hard budgets, cursor lifetime and replay retention. At G2 compare distinct IDs to an independent read, exercise overlapping pages, cancellation, expiry and throttling. Measure representative latency at G4.

## ADR-06 · Version the API and fixtures independently

**SEC-01, TRC-02, NFR-02 · H02–H07, H09 · T03, T10, T13**

Use the [OpenAPI 3.1 draft 1](../contracts/hosted-v1.openapi.json) under `/api/v1`. The local batch routes lack scoped continuation and single-field delivery. The contract lets client and service teams test those behaviors separately.

- `GET /session` returns allowed profiles and generation with an `X-CSRF-Token` header. All POSTs require cookie, exact same Origin, anti-forgery value and `X-Studio-Generation`. `POST /connections` returns 202 with the fixed `/auth/continue` path. Refresh session after callback. `POST /disconnect` revokes scope.
- `POST /searches`, `/investigations`, `/pages` and `/details` additionally require `X-Request-Revision`. Bind each investigation to the search reference and hit, and each detail to the investigation, trace and field. Reject stale results in the client and worker.
- Keep upstream continuation URLs server-side. Bind opaque cursors to ADR-02 scope plus query digest, projection, read reference, revision and expiry. Recheck on replay. An expired cursor returns 410 and requires explicit restart. Use stable errors and a diagnostic reference.

Maintain [HTTP exchanges](../contracts/README.md) independently of the [domain fixture v1](../fixtures/README.md). The latter uses synthetic Web API rows, a fixed clock, alias-based edits, coverage and calibration inputs, expected operation membership, reasons, edges and metrics. Replay original order, reversed order and overlapping rows. Compare worker results to the same expectations before replacing the engine.

**G0 evidence** consists of offline schema checks and reference fixture tests. They cannot establish actual server enforcement. Require candidate HTTP tests at G1–G3. Version incompatible changes and invalidate incompatible cursors before rollout.
