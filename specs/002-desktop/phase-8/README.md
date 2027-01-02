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
