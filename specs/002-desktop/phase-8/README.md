# DES-08 · Desktop identity and environment isolation

[G7](../phase-7/decision.md) keeps WPF + WebView2 primary and Avalonia and Electron as supported fallbacks on Windows 11 25H2 x64 or later qualified versions. The three applications share one identity library, engine and client. All Phase 8 checks here use fictional accounts, local transports or disposable engine copies. No tenant, consent or Windows client-device qualification is implied. G8 remains open.

## T35 · Publisher setup

**Success.** A publisher installs the same single public registration ID alongside each packaged engine. On restart, the native options endpoint enables Microsoft and URL sign-in without returning the ID. The regular sign-in action requires no tenant, URL or app ID from the user. The publisher uses the organizational authority, mobile and desktop redirect `http://localhost` and only delegated Dynamics CRM `user_impersonation`.

**Denial.** Cancelled registration, a switched directory or ambiguous permission must never submit an application. An absent, empty, malformed or multiline ID disables both publisher actions. Retain advanced setup and offline samples. An unapproved or denied request never enters an investigation. A configured build alone does not establish tenant consent.

**Verification.** Run `python3 -B -m unittest discover -s desktop/ci` on Linux and `dotnet test desktop/Studio.Engine.Tests`. The packaging job exercises a private copy of each engine with and without a synthetic registration, checks denial and compares the original inventory. The [client walkthrough](../../../hosted/client/desktop-check.mjs) simulates consent errors without opening a Microsoft session.

**Live handoff.** Follow [publisher setup](../../../desktop/PUBLISHER-SETUP.md) after provisioning. Record the registration review, enterprise application check, consent outcome, conditional access and a protected evidence reference. Never include a credential in the package. Roll back the complete package to revert the publisher identity. No real registration, consent or service principal was created in these checks.
