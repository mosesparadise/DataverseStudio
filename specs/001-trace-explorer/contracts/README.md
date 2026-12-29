# T03 hosted Trace Explorer contract

**Draft 1 · Accepted as the [G0 implementation baseline](../phase-0/README.md#decision-log) on 2026-12-29.** This first contract describes the hosted pilot in [technical design section 15](../../../docs/technical-design.md#15-hosted-api-contract). It provides test data for parallel client and service work. It grants no deployment approval. The [v4 local adapter](../../../v4/server/README.md) uses different routes and returns unmasked detail.

**Phase 5 candidate.** Draft 2 extends the approved baseline for synthetic verification only. An active authorized session advertises enabled capabilities in the comma-separated X-Studio-Features response header. An absent header leaves these features off. A service restart resets optional process state and requires a new session.

## Files and validation

[OpenAPI 3.1 document](hosted-v1.openapi.json) · [Successful exchanges](examples/success.json) · [Error exchanges](examples/negative.json) · [Rejected payloads](examples/invalid.json) · [Offline validator](validate_contract.py)

Use Python 3.10 or later with `jsonschema>=4.18,<5`. If needed, install it in a separate development environment. Run this command from the repository root.

```sh
python3 specs/001-trace-explorer/contracts/validate_contract.py
```

The script checks local references, component schemas under JSON Schema Draft 2020-12, operation coverage, security declarations, required headers, no-store policy and synthetic payloads. It checks selected semantic rules for UTC windows, read references, distinct counts and detail identity. It also tries adding sensitive fields to otherwise valid summaries and details. This is a targeted test of the contract. It does not certify OpenAPI tooling compatibility, execute Gherkin, run an HTTP service or prove authorization, masking, retention or real Dataverse behavior.

Every success and error fixture has a name, operation ID and HTTP status. A request or response body appears only when defined by that operation. Fixtures intentionally omit actual headers, cookies, identities and credentials. All handles and row IDs are synthetic. Negative exchanges can contain well-formed bodies that fail authorization, timing or scope checks. Invalid payloads are separate counterexamples expected to fail the named schema.

## Contract decisions

| Area | Expected behavior | Related scenarios |
| --- | --- | --- |
| Session | Authenticate the operator before exposing aliases. GET /session returns a generation and supplies the anti-forgery value in X-CSRF-Token. All POSTs require the session cookie, exact same Origin, anti-forgery value and X-Studio-Generation. | A01–A04, H02 |
| Switching | POST /connections revokes prior scope before starting a new login. Its 202 response instructs the client to navigate to the fixed same-origin /auth/continue path. Browser redirects and callbacks are outside the JSON contract. Refresh the session after callback. Cancellation leaves the user disconnected. | H02, H11 |
| Authorization | An investigation permission permits summaries. A separate permission allows only the requested masked text. Recheck current policy, organization and membership at release. A detail-only 403 preserves permitted summaries. A trace revocation clears the session. | H03, H09 |
| Private views | The views switch enables stepId and maxDepth plus POST /views. Require the same generation, origin, CSRF and active permissions as search. The command has no trace revision. Open returns a template. Other commands return private metadata. | H12 |
| Authorized links | The links switch enables POST /resolve. Require the recipient's current investigation permission, verified destination and an exact match before issuing a new search reference. A link supplies no grant. | H13, H17 |
| Bookmarks | The bookmarks token enables tab-only notes and comparison. Reopen with one exact trace ID search followed by verified expansion. No note, saved label or comparison state crosses the API. | H14, H17 |
| Analytics | The analytics token enables calculations on the last search response in tab memory. Opening a group uses the existing search handle. Expansion, visible rows, local sorts and inspector activity cannot increase the report sample. | H15, C07–C09 |
| Search | Combine predicates on a single source row in a positive half-open creation-time interval no longer than 24 hours. An exact ID search bypasses time filters. Return source summaries only. Keep the original hit set immutable during expansion. | H04, H05, H15 |
| Revision | A tab supplies X-Request-Revision on data POSTs. A replacement query or selection advances the relevant view revision. A page continuation uses its originating read revision. Older responses cannot update a replacement view. | H02, H06, H09 |
| Evidence | Normalize invalid association IDs to null. Never include caller assignments or configuration in a summary. Retrieve authorized rows across the whole correlation. The separate worker handles H07, including cycles, conflicts and unavailable calibration. | C01–C08, H07 |
| Details | A masked value can be an empty string. A known missing value is absent. An unread source value is unavailable. In either case text is null. A masking failure returns a safe error without any field data. No raw access, registration, file or export route exists. | H03, H09, H13 |

## Resolving a trace reference

The same-origin root URL carries a fragment of the form `#trace/<profileKey>/<organizationId>/<traceLogId>` with an optional final `/<correlationId>`. Only a catalog alias and normalized nonzero GUIDs belong in this reference. Treat copied references as sensitive. Do not include credentials, account labels, comments or diagnostics. Do not send the fragment or a caller-supplied URL to the API.

Resolve under the recipient's verified connection. POST the four fields to `/api/v1/resolve`, using explicit JSON null for an isolated row. Omitting correlationId is invalid. Compare both the profile and organization with the authenticated scope before any source query. Require one exact row and its requested association. The returned search page starts an independent read. Use its cursor for exception classification and its readRef as searchRef for expansion. Recheck membership when expanding, including for isolated records.

An expired session, lost grant or changed generation invalidates the request. A disabled feature returns 403. A missing row, different profile, organization mismatch or wrong correlation returns 404 with selection_unavailable. Leave the inspector empty and offer a new search. Never substitute another execution. These rules are exercised with [service tests](../../../hosted/Studio.Web.Tests/LinkResolutionTests.cs) and [link parsing tests](../../../hosted/client/tests/links.test.ts).

## Pagination and cancellation

1. The first search page supplies a readRef. Pass it as searchRef with one hitId to start an investigation. Use the investigation readRef as investigationRef when inspecting its members. Keep both sets independent. A missing or mismatched selection cannot fall through to a different execution.
2. Retain the latest acknowledged continuation while an HTTP read is pending. On cancellation, abort that request, retain the visible hit and mark unfinished retrieval partial. Resubmit the same cursor with its original revision after a lost response. Only the latest continuation response is replayable. A subsequent successful advance or expiry ends that replay window. Merge by trace ID within one verified scope. A new cursor must never double count a repeated Dataverse row.
3. Bind continuation state to the authenticated tenant, account, delegated user, organization, query digest, projection, generation, read reference, revision and expiry. Recheck all bindings before every read. Never send an upstream continuation URL to a client. An expired cursor returns 410 and requires explicit restart. A 429 carries a retry delay in seconds in both the header and the safe error body.
4. Each example page allows up to 250 summaries and 250 classification changes. The cumulative retrievedCount is the number of distinct executions for this read. A complete summary can still require an exception projection page. Classification changes refer only to rows already delivered. An incomplete classification leaves unverified rows unknown. A completed read says nothing about historical capture.
5. If interruption occurs before an initial response yields any cursor, no continuation exists. Keep the originating hit available and offer an explicit restart. A partial page without a cursor also requires restart.

### T10 operating limits

The service keeps up to eight read chains in memory per session. Opening a ninth displaces the oldest investigation, or the oldest search if there are no investigations. Two trace requests may run concurrently, with sequential advancement within each chain. A read expires ten minutes after creation or at session expiry, whichever comes first. Expired, evicted and superseded cursors return 410 under an active session. Trace retrieval has a 45-second budget per request and each decoded upstream response is limited to 4 MiB.

Each projection pauses at page boundaries every 2,000 source rows before deduplication or 24 source pages if more remain. Show `limit_reached` and offer explicit resume using `nextCursor`. At a cumulative 10,000 source rows or 120 pages per projection, further results require an explicit restart. Check both `retrievalState` and `exceptionState` when presenting partial results. The [T10 service decisions](../phase-2/t10.md) cover retries, authentication and independent exception classification. [G1 remains open](../phase-1/README.md) and deployed trace reads default to disabled.

The walkthrough uses a synthetic four-row stock example. It pins the first match, merges a later page without a duplicate, inspects a masked value, distinguishes a known absent field and applies a later exception update. The separate adverse examples cover account changes, cross-account cursors, missing rows, denial, masking failure and throttling. Validate the actual client and service with the [hosted acceptance examples](../hosted.feature) before recording release evidence.
