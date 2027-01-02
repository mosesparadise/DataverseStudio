# DES-08 · Desktop identity and environment isolation

[G7](../phase-7/decision.md) keeps WPF + WebView2 primary and Avalonia and Electron as supported fallbacks on Windows 11 25H2 x64 or later qualified versions. The three applications share one identity library, engine and client. All Phase 8 checks here use fictional accounts, local transports or disposable engine copies. No tenant, consent or Windows client-device qualification is implied. G8 remains open.

## T35 · Publisher setup

**Success.** A publisher installs the same single public registration ID alongside each packaged engine. On restart, the native options endpoint enables Microsoft and URL sign-in without returning the ID. The regular sign-in action requires no tenant, URL or app ID from the user. The publisher uses the organizational authority, mobile and desktop redirect `http://localhost` and only delegated Dynamics CRM `user_impersonation`.

**Denial.** Cancelled registration, a switched directory or ambiguous permission must never submit an application. An absent, empty, malformed or multiline ID disables both publisher actions. Retain advanced setup and offline samples. An unapproved or denied request never enters an investigation. A configured build alone does not establish tenant consent.

**Verification.** Run `python3 -B -m unittest discover -s desktop/ci` on Linux and `dotnet test desktop/Studio.Engine.Tests`. The packaging job exercises a private copy of each engine with and without a synthetic registration, checks denial and compares the original inventory. The [client walkthrough](../../../hosted/client/desktop-check.mjs) simulates consent errors without opening a Microsoft session.

**Live handoff.** Follow [publisher setup](../../../desktop/PUBLISHER-SETUP.md) after provisioning. Record the registration review, enterprise application check, consent outcome, conditional access and a protected evidence reference. Never include a credential in the package. Roll back the complete package to revert the publisher identity. No real registration, consent or service principal was created in these checks.

## T36 · Independent sandbox expectations

Use [two fictional environments and three roles](sandboxes.json). A permitted reader opens a shared trace ID in Sales UAT and expands it to four executions across three requests. The same ID in Service QA expands to two independent executions. The restricted user can read summaries only. A denied user cannot start an investigation. An authorized query for a missing ID returns a successful empty result. Never treat an empty authorized read as evidence of denial.

The [engine fixture tests](../../../desktop/Studio.Engine.Tests/SandboxMatrixTests.cs) compare the sample query and expansion path against hand-specified operations, request groups, depths, timings and exception counts. These tests only establish dataset behavior. T39 must exercise the role expectations through native authorization. The public matrix has no field for granting real access. See the [protected setup and cleanup checklist](sandbox-readiness.md) before any live work.

## T37 · Sign-in and destination confirmation

A synthetic Microsoft account may pick only an enabled commercial sandbox discovered for its directory. Clicking **Connect** confirms the displayed organization. Explicit URL, manual setup and reviewed OAuth connection strings must resolve a single matching sandbox before activation. A successful interactive challenge must preserve the original tenant, home account and subject. Verify delegated `WhoAmI` and the trace privilege probe before exposing a workspace. Dataverse user ID and Entra object ID are separate identifiers.

Reject an unconfirmed request, injected organization pins on discovery, stale or ambiguous destinations, swapped identities and empty user bindings. Cancelled or denied interaction must leave no usable session or stale picker. Return safe guidance without reflecting the original input. Exercise the identity and engine test projects, desktop connection parser tests and Electron picker walkthrough. The simulated interactive challenge does not establish live MFA behavior.

## T38 · Session boundaries and optional storage

A picker has a one-hour limit. Activating or switching sandboxes may shorten that window to grant expiry and must never extend it. Expiry must cancel a delayed read without a second request. Sign-out during authorization must prevent late completion. Prove that a fresh authorization rediscovering the same user and sandbox cannot reuse the previous generation, CSRF token, search reference or saved view. Deny a failed renewal and require interactive sign-in again.

Keep MSAL in process by default. A protected cache requires explicit user consent and a qualified platform. Test missing protection, corrupted storage, separate accounts, client IDs and directories, and removal with synthetic bytes. Never put a token in renderer storage, an unprotected file, logs or test reports. Keep opt-in unavailable in distributed builds pending the Windows storage review.

**Rehearsal.** Run the [session tests](../../../desktop/Studio.Engine.Tests/SessionTests.cs) with the controllable clock. Block a resource challenge and separately a trace read. Advance to expiry or submit an authenticated sign-out. The pending operation must terminate, the previous generation must be unusable and a fresh sign-in must rediscover the account. A normal same-account sandbox switch keeps only the owner's private view partitions. Reauthentication drops them.

**Storage review.** [ProtectedCache](../../../desktop/Studio.Identity/ProtectedCache.cs) registers MSAL V3 callbacks for a single verified client, resource tenant and home account. Windows Data Protection encrypts the key ring for the current OS user. The adapter replaces a protected blob atomically and clears temporary plaintext buffers. Corruption fails closed. The [cache tests](../../../desktop/Studio.Identity.Tests/ProtectedCacheTests.cs) use fictional payloads and temporary directories. Run them on Windows as well as Linux. A CI round trip alone cannot verify cross-user isolation on the supported Windows 11 baseline, interactive renewal or Microsoft policy. Require those checks, a user-facing opt-in and forget workflow, and storage review before enabling persistence. The shared engine currently creates only in-memory sign-ins. Sign-out cannot clear Microsoft browser cookies.

## T39 · Native trace permissions

The [candidate policy](access-policy.md) must agree with the signed-in directory and account, registered client, verified organization, URL and Dataverse user. A delegated trace probe establishes Dataverse access only. Require independent Studio permission before creating an investigation. Preserve the sample-only fixture policy.

Exercise six cases from the synthetic matrix. Deny both unauthorized activations. For summary-only access, allow search and correlation while rejecting direct message and exception commands before any field request. For masked access, accept both commands only for current investigation members and withhold the original text. Force missing policy, provider failure, invalid roles, expiry, account drift and revocation during a response. Discard the result and require a fresh verified connection on a downgrade. No automatic upgrade. Repeat with protected, signed role evidence before G8.

## T40 · Destination hints and directory changes

Keep up to five verified recents and allow favourites for current destinations. Keep hints in this native process only. Bind them to the client, resource directory, signed-in subject, organization and root URL. Discoveries supply all display labels. A hint must never supply a URL or an identity. Recheck the account, discovery record, URL, organization, user and permissions before opening a picker selection. On revocation discard that destination and withhold the previous investigation. Keep single-URL discoveries isolated.

Verify a first connection, a duplicate, both sandbox orders, removing one recent or favourite, signing out, a different subject with the same label, another directory, returning as the original account, and forgetting its hints. Reject mismatched keys, labels, origins, revoked membership, forged commands, stale generations and pending responses across switches. Switching directory must clear the workspace and start a fresh explicit sign-in. Forget signs out and clears this account's hints in this client and directory. Neither action removes Microsoft browser cookies.

## T41 · G8 comparison

**Expected.** For WPF, Avalonia and Electron, stage the exact engine and identity assemblies from the candidate package in separate test directories. Run the same synthetic identity and engine suites, including both sandbox aliases and all three role outcomes. Independently launch all three packaged applications for sample correlation, inspection, switching and disconnect. Compare package inputs before and after testing. Generate a synthetic receipt containing artifact fingerprints, test counts and explicit live holds.

**Fail closed.** Missing or mismatched applications, stale test outputs, empty reports, skipped cases, incomplete roles, a failed process or a changed package block the receipt and the build. Never replace the [G8 decision](g8.md) with CI status. No actual tenant, registry provisioning or real Microsoft prompt belongs in CI.
