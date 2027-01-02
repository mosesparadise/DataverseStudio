# Dataverse Studio implementation plan

**Specification driven development for the Windows desktop release**

Continue synthetic testing across all three Windows editions while preparing the publisher registration and two approved Dataverse sandboxes. The first release should let a Power Platform professional sign in with Microsoft, pick an eligible sandbox and explain a failed plug-in operation without installing a Studio server or creating a personal app registration.

The [product requirements](product-requirements.md) define DES-07 through DES-13. The [technical design](technical-design.md) separates the installed application's private engine from the hosted service. This plan assigns the work, names the prerequisite decisions and defines the evidence needed to advance. The [Linear project](https://linear.app/mosesparadise/project/dataverse-studio-6cbe058864dd) holds the operational backlog.

## What is ready and what comes next

The original [PR 27](https://github.com/mosesparadise/DataverseStudio/pull/27) packages exposed an Avalonia Windows startup defect. The [corrected set](../specs/002-desktop/phase-7/baseline.json) from `a4af94d` passed the [synthetic Windows comparison](../specs/002-desktop/phase-7/comparison.md). Product and Engineering approved [G7](../specs/002-desktop/phase-7/decision.md) with WPF and WebView2 as primary and Avalonia and Electron as fallbacks. Managed client qualification, live access, the final host and distribution approval remain separate decisions.

| Milestone | Outcome | Entry and sequencing |
| --- | --- | --- |
| 7 · G7 · P0 | Windows pilot approved | Maintain WPF, Avalonia and Electron against the [same sample](../desktop/START-HERE.md). |
| 8 · G8 · P0 | Confirm access and select the default | Begin publisher and sandbox preparation immediately. Combine native and live evidence after G7. |
| 9 · G9 · P0 | Qualify Trace Explorer | Test under the authorized user and reconcile results with independent Dataverse records after G8. |
| 10 · G10 · P1 | Decide productivity features | Start local work after G7. Include only options that pass their evidence review. |
| 11 · G11 · P0 | Qualify signed distribution | Plan after G7. Bind the verified G9 build and feature list to the signed packages. |
| 12 · G12 · P0 | Run beta and decide on version 1.0 | Require G11 and a separate beta decision. Publication needs its own authorization. |
| 13 · G13 · P1 | Establish a module platform | Start after the version 1.0 release review. Evaluate ten candidate tools independently. |

**Phase 8.** T35 and T36 can run independently. Use synthetic inputs until publisher and sandbox provisioning and the live test window are confirmed. Coordinate T36 with [MOS-5](https://linear.app/mosesparadise/issue/MOS-5) to reuse identities and test data where approved. Desktop testing has no dependency on the hosted VPS, its certificate or its sign-off. If a workflow artifact expires, rebuild a matched set from the reviewed revision and record the new hashes before comparing it.

**Release sequence.** T34 and the identity work converge at T41. T47 and the packaging recovery drill converge at T59. T60–T64 cover beta through the stable release decision. A hold stops promotion, even if a planning ticket has been closed. A team may prototype a later feature with fixtures while a live decision is pending. It must never present fixture results as live approval.

**Optional scope.** T53 and T59 are linked in Linear. Require T53 evidence for any productivity option included in the signed version. Otherwise document each deferral with its owner and review point, disable the feature and verify its absence. A disabled option cannot delay core packaging. G13 has no bearing on version 1.0 readiness.

## How to deliver each desktop task

1. **Specify.** Identify the user, requirement, authorized environment, entry state, visible outcome and denied case. Write one reproducible success example and one failure example before changing code.
2. **Design.** Identify the responsible shell, client, worker or engine. Specify identity, data lifetime, cancellation, error handling and rollback. Record incompatible changes in a reviewed decision.
3. **Implement and test.** Add a failing test or a characterization test first. Keep desktop and hosted build modes distinct. Maintain, build and test all three desktop applications throughout subsequent phases. Ending or reducing support for any application requires the project owner’s explicit approval. Changes to shared inputs require both suites and a reviewed Phase 6 snapshot when the fingerprint changes.
4. **Review.** Check the diff, tests, scans and documentation for the same revision. Use the existing pull request and squash-merge workflow for implementation work. Rerun affected checks on the integrated build.
5. **Decide.** Record the gate, revision, platform, fixture or protected sandbox reference, expected and observed outcomes, defects, decision owner, stop condition and recovery action. Store only sanitized references in Linear. Retain signed evidence separately.

The desktop backlog contains 50 tasks. Each first-column link opens its Linear issue. The last column lists all direct blockers. A role names the expected lead, with individual assignments and dates left open. The two completed prerequisites for T29 are [MOS-4](https://linear.app/mosesparadise/issue/MOS-4) and [MOS-30](https://linear.app/mosesparadise/issue/MOS-30). Re-estimate the delivery schedule after the native host comparison and the first approved sign-in.

## Phase 7 Desktop architecture and host selection

**DES-07 · P0 · G7**

Compare WPF with WebView2, Electron and Avalonia on the same Windows x64 device. Preserve Trace Explorer and the shared .NET engine. Start with the unsigned PR #27 builds and fictional data. After a packaging fix, repeat all three comparisons with the [matched replacement builds](../specs/002-desktop/phase-7/README.md). A Windows test device is enough to begin.

| Work item | Delivery and acceptance | Depends on |
| --- | --- | --- |
| [T29 · MOS-31](https://linear.app/mosesparadise/issue/MOS-31/t29-freeze-the-desktop-comparison-baseline) QA | **Freeze the desktop comparison baseline.** Pin the three Windows x64 builds, distribution hashes, engine revision, fixture and comparison script. Include the enhanced trace reader as a regression case. Reproduce the same Sales UAT hit and Service QA switch in each app. Reject any mixed revision or missing asset. | MOS-4, MOS-30 |
| [T30 · MOS-32](https://linear.app/mosesparadise/issue/MOS-32/t30-measure-windows-resource-use-and-lifecycle) Performance QA | **Measure Windows resource use and lifecycle.** Measure time to a usable window over at least three cold starts per host. Include renderer and engine memory, idle use and shutdown. Repeat on the same machine, account, scale and sample. Verify that the engine and renderer exit after normal close and a forced shell exit. | T29 |
| [T31 · MOS-33](https://linear.app/mosesparadise/issue/MOS-33/t31-review-native-trust-boundaries) Security | **Review native trust boundaries.** Review navigation restrictions, WebView2 and Electron policies, the private loopback channel, per-launch authorization and crash handling. Show that external pages, invalid origins and missing launch credentials cannot read the engine. Close each host and verify access ends. | T29 |
| [T32 · MOS-34](https://linear.app/mosesparadise/issue/MOS-34/t32-compare-native-trace-workflows-and-accessibility) Design and QA | **Compare native trace workflows and accessibility.** Use the same keyboard and mouse walkthrough in WPF, Electron and Avalonia. Include nested operations, reader expansion, text search, long frames and switch cancellation. Confirm focus order, selection, scroll and keyboard escape at normal scale and 200% zoom. Record native differences separately from shared UI defects. | T29 |
| [T33 · MOS-35](https://linear.app/mosesparadise/issue/MOS-35/t33-score-support-and-maintenance-trade-offs) Engineering | **Score support and maintenance trade-offs.** Compare package size, startup, UI fidelity, accessibility, runtime dependencies, security patching and supported platforms. Include licensing and operating cost. Publish scoring criteria and raw results. Mark unknowns explicitly and disqualify any candidate with an unresolved access or isolation failure. | T30, T31, T32 |
| [T34 · MOS-36](https://linear.app/mosesparadise/issue/MOS-36/t34-g7-select-a-provisional-windows-host) Product and Engineering | **G7 Select a provisional Windows host.** Record the provisional host, supported Windows versions and architectures, distribution constraints, fallback host and rationale in a desktop architecture decision. Account for all three candidates and any dissent. Update the PRD, design and test matrix. Reserve final selection for the G8 live comparison. | T33 |

**G7 approved on 2027-01-02.** Product and Engineering approved [ADR-07](../specs/002-desktop/phase-7/decision.md) with WPF and WebView2 as primary, Avalonia and Electron as fallbacks, and Windows 11 25H2 x64 as the minimum. Keep all three applications in the [Windows test matrix](../specs/002-desktop/phase-7/test-matrix.md). G8 requires live results before Product confirms the default.

## Phase 8 Microsoft sign-in and Dataverse connectivity

**DES-08 · P0 · G8**

Let users sign in with Microsoft, select an eligible commercial sandbox and switch accounts safely. Start identity and sandbox preparation alongside Phase 7. The publisher registration and approved test identities can be prepared immediately. Reserve real reads for the authorized test window. The desktop path needs no VPS.

| Work item | Delivery and acceptance | Depends on |
| --- | --- | --- |
| [T35 · MOS-37](https://linear.app/mosesparadise/issue/MOS-37/t35-configure-the-publisher-microsoft-application) Identity owner | **Configure the publisher Microsoft application.** Register the publisher public client for organizational accounts, loopback redirect and delegated Dynamics CRM access. Configure the public client ID in an evaluation build without a secret. Exercise a configured build and an unconfigured build. Normal discovery requires no end-user URL or identifiers. Show an actionable fallback when setup or tenant consent is missing. | None |
| [T36 · MOS-38](https://linear.app/mosesparadise/issue/MOS-38/t36-prepare-the-desktop-sandbox-test-matrix) Environment owner | **Prepare the desktop sandbox test matrix.** Arrange two approved commercial sandboxes, two permitted accounts with distinct entitlements and a denied account. Capture a nested operation, known failures and independent expected results. Reuse approved MOS-5 access where available. Confirm the test window, consent, revocation procedure and cleanup. Include a restricted account and an empty read. Keep organization and user identifiers in the protected record. No VPS is needed. | None |
| [T37 · MOS-39](https://linear.app/mosesparadise/issue/MOS-39/t37-qualify-sign-in-discovery-and-manual-connections) Identity engineering | **Qualify sign-in, discovery and manual connections.** Test delegated MSAL sign-in, MFA, discovery, tenant choice, URL entry, sanitized OAuth connection strings and explicit destination confirmation. Match user, directory and organization against trusted records. Exercise cancellation, empty discovery, missing consent, invalid configuration and ambiguous responses. Reject unsupported targets and pasted secrets. | T35, T36 |
| [T38 · MOS-40](https://linear.app/mosesparadise/issue/MOS-40/t38-protect-account-changes-and-token-renewal) Security engineering | **Protect account changes and token renewal.** Specify and test memory-only sessions, expiry, reauthentication and opt-in OS-protected persistence. Separate all state by account, tenant and organization. Cancel a pending read on disconnect or switch. Deny reused session handles. Verify sign-out clears Studio state. Disable persistence when protection is unavailable and keep tokens out of the renderer, files and logs. | T35 |
| [T39 · MOS-41](https://linear.app/mosesparadise/issue/MOS-41/t39-enforce-desktop-trace-entitlements) Security | **Enforce desktop trace entitlements.** Resolve the gap between the current masked-reader capability and summary-only roles. Enforce the approved field policy in the native engine or exclude unsupported roles. Reject unavailable or unverified policy. Direct requests from a denied identity fail before investigation. A summary-only user cannot obtain a diagnostic body. Verify revocation and fail-closed masking with no raw field or sensitive logging. | T36, T37 |
| [T40 · MOS-42](https://linear.app/mosesparadise/issue/MOS-42/t40-scope-recent-and-favourite-environments) Client engineering | **Scope recent and favourite environments.** Add account-scoped recent and favourite destinations, remove and forget controls and an explicit directory switch. Keep production and unsupported clouds excluded until separately specified and approved. Recheck discovery and permissions before reopening. Reject changed or revoked destinations, withhold another account’s labels and purge the previous workspace including pending results. | T37, T38 |
| [T41 · MOS-43](https://linear.app/mosesparadise/issue/MOS-43/t41-g8-confirm-live-connectivity-and-the-default-host) Environment owner and Security | **G8 Confirm live connectivity and the default host.** Run the same permitted, restricted and denied flows on all three native Windows editions. Compare MFA return, discovery, pending-read switches, permission loss and sign-out. Verify two-sandbox identity and isolation results for every host. Resolve failures or explicitly exclude the affected host. Confirm the supported default and update the provisional decision before qualification. | T34, T39, T40 |

**G8 open.** The [synthetic rehearsal and live sign-off matrix](../specs/002-desktop/phase-8/g8.md) separate test-host evidence from the native offline walkthrough and the remaining live checks. Keep the G7 primary, both fallbacks and the Windows 11 25H2 x64 minimum in force.

**G8 decision.** The Environment owner and Security sign the two-sandbox identity, denial and isolation matrix. Product confirms the default host with native results from all three editions.

## Phase 9 Trace Explorer live qualification

**DES-09 · P0 · G9**

Verify real correlation, protected inspection, reporting and recovery across the three maintained Windows hosts against independent authorized queries. Use G8 for live work. Freeze the comparison interval, known operations and test roles. Keep trace bodies out of the review packet.

| Work item | Delivery and acceptance | Depends on |
| --- | --- | --- |
| [T42 · MOS-44](https://linear.app/mosesparadise/issue/MOS-44/t42-reconcile-live-search-and-interrupted-reads) Service engineering and QA | **Reconcile live search and interrupted reads.** Compare time and ID searches, exception evidence, paging, cancellation and resume with an independent authorized query across a fixed interval. Reconcile the distinct IDs for filtered and expanded results. Test duplicate pages, deleted rows, expired cursors, delay and throttling. Keep partial or unknown evidence visible. | T41 |
| [T43 · MOS-45](https://linear.app/mosesparadise/issue/MOS-45/t43-verify-correlation-across-messages-and-depths) Domain engineering | **Verify correlation across messages and depths.** Run a known multi-plug-in operation with peer steps, depth changes and synchronous and asynchronous requests. Compare the graph with the independent record and reversed fixture inputs. Retain original matches and isolated invalid IDs. Show unresolved callers for ambiguous or incomplete data. Require separate timing calibration before enabling inferred edges. | T42 |
| [T44 · MOS-46](https://linear.app/mosesparadise/issue/MOS-46/t44-qualify-the-protected-diagnostic-reader) Product and Security | **Qualify the protected diagnostic reader.** Resolve C06 for desktop. Keep full examples synthetic and live text masked. Verify long messages, exception summaries, frame navigation, wrapping, search and keyboard focus. Repeat L01 for permitted, summary-only and denied roles. Exercise L02 with session expiry, stale selection, markup and masking failure. Clear visible details immediately on a switch. | T41 |
| [T45 · MOS-47](https://linear.app/mosesparadise/issue/MOS-47/t45-reconcile-analytics-and-investigation-handoff) Data engineering | **Reconcile analytics and investigation handoff.** Check report populations, 16 time buckets, independent percentiles, comparison and navigation back to the original hits. Exercise copied identifiers under another user. Verify report counts, unknown exceptions and sample size. Reject deleted, tampered or wrong-scope targets without selecting a substitute. Purge notes and comparisons when scope changes. | T42 |
| [T46 · MOS-48](https://linear.app/mosesparadise/issue/MOS-48/t46-measure-performance-and-accessible-operation) QA and Design | **Measure performance and accessible operation.** Measure at least 100 warm runs per task on representative data. Test keyboard-only use, a screen reader, high contrast, 200% zoom and narrow layouts. P95 must be at most 3 s for 250 rows, 5 s for a 1,000-row graph and 200 ms for selection. Separate cold, throttled and failed runs. Verify warnings, focus and expiry announcements against WCAG 2.2 AA. | T43, T44, T45 |
| [T47 · MOS-49](https://linear.app/mosesparadise/issue/MOS-49/t47-g9-accept-the-desktop-investigation-workflow) Product, QA and Security | **G9 Accept the desktop investigation workflow.** Replay an end-to-end incident from sign-in to handoff on each host using the same reviewed build. Review mismatches, unsafe disclosures, unresolved accessibility findings and recovery. Bind each included capability to a passing test or an explicit permitted P1 exclusion. Block on any unauthorized disclosure, false caller, stale detail or unexplained missing row. | T46 |

**G9 decision.** QA, Product and Security sign the reconciliation, performance, accessibility and field-policy results. Hold on unexplained rows, stale details, unsupported caller edges or disclosure.

## Phase 10 Desktop productivity and preferences

**DES-10 · P1 · G10**

Improve navigation, windows, refresh and private settings. Evaluate export separately and keep it disabled. After G7, use fixtures for local work including T50. Repeat saved search and other connected checks at T53 after G8. Only verified options may enter the beta.

| Work item | Delivery and acceptance | Depends on |
| --- | --- | --- |
| [T48 · MOS-50](https://linear.app/mosesparadise/issue/MOS-50/t48-persist-accessible-display-preferences) Client engineering | **Persist accessible display preferences.** Implement light and dark themes, column order, widths, density and pane layout. Store only allowed display preferences per local user with a reset action. Restart and verify that layout returns without accounts, identifiers or traces. Reset corrupt settings safely. Check contrast, high contrast, scaling and keyboard resizing. | T34 |
| [T49 · MOS-51](https://linear.app/mosesparadise/issue/MOS-51/t49-manage-investigation-tabs-and-detached-readers) Desktop engineering | **Manage investigation tabs and detached readers.** Open several investigations under one active identity and detach the selected trace or exception reader. Bind each window to its originating tab, generation and request revision. Switch account or close the parent during a slow read. All prior windows must clear. Reattach without losing focus or showing a different execution. Verify engine shutdown. | T34 |
| [T50 · MOS-52](https://linear.app/mosesparadise/issue/MOS-52/t50-reopen-private-saved-searches-safely) Client engineering and Privacy | **Reopen private saved searches safely.** Reuse approved search criteria with rename, deletion and owner checks. Define lifetime, isolation, migration and removal before enabling any durable criteria store. Reopen a relative interval against the current clock and preserve fixed dates. Execute a fresh authorized query. Prevent cross-account reads and prove expiry and deletion. | T40 |
| [T51 · MOS-53](https://linear.app/mosesparadise/issue/MOS-53/t51-add-manual-and-scheduled-refresh) Client engineering | **Add manual and scheduled refresh.** Add an explicit refresh action, optional schedule, last-success time and pause state. Serialize refresh per tab and share the engine budget. Throttle or reorder responses and change account during refresh. Stop on denial or expiry, prevent overlapping reads and show when the selected record disappears. | T42, T49 |
| [T52 · MOS-54](https://linear.app/mosesparadise/issue/MOS-54/t52-complete-keyboard-navigation-and-review-export-scope) Design and Privacy | **Complete keyboard navigation and review export scope.** Add discoverable shortcuts to move among tabs, reader, search and results. Specify any future export audience, fields and destination separately. Keep live diagnostic export disabled. Test without a mouse at 200% zoom. Restore focus from a detached reader. Verify that no shortcut, menu, file action or engine route exposes disabled export. | T48, T49 |
| [T53 · MOS-55](https://linear.app/mosesparadise/issue/MOS-55/t53-g10-decide-the-productivity-feature-set) Product and Privacy | **G10 Decide the productivity feature set.** Review item-level evidence and account isolation for each included capability. Record the owner, reason and review point for deferrals. An incomplete option stays off. Repeat the switch with two tabs, pending refresh and an open reader. Verify the release configuration excludes every deferred route and restores only approved state. | T50, T51, T52 |

**G10 decision.** Product and Privacy identify the included features with verified lifecycle and accessibility evidence. Record explicit deferrals and disable unfinished features. Optional work cannot delay core packaging.

## Phase 11 Signed packaging and updates

**DES-11 · P0 · G11**

Build a signed installer and portable package, verify provenance and rehearse safe update, uninstall and rollback. Start packaging design after G7. Use a private test channel. Qualify the exact G9 build with only accepted features before beta.

| Work item | Delivery and acceptance | Depends on |
| --- | --- | --- |
| [T54 · MOS-56](https://linear.app/mosesparadise/issue/MOS-56/t54-define-versioning-and-protected-release-channels) Release Engineering | **Define versioning and protected release channels.** Choose semantic versioning, release notes, supported runtimes, beta and stable channels, signing ownership and artifact retention. Extend the existing Windows workflow design. Separate review builds from protected signing and approval. Confirm pull requests lack signing or publication credentials and reruns produce distinct immutable evidence. | T34 |
| [T55 · MOS-57](https://linear.app/mosesparadise/issue/MOS-57/t55-build-and-verify-signed-windows-payloads) Build engineering | **Build and verify signed Windows payloads.** Build from locked dependencies on a clean runner. Generate an inventory and notices. Sign the selected app and engine through protected signing, scan the payload and attest hashes. Block on a failed test or scanner, high or critical finding, unexpected signing identity, missing notices or changed payload. Verify the approved revision and publisher independently. | T54 |
| [T56 · MOS-58](https://linear.app/mosesparadise/issue/MOS-58/t56-package-installer-and-portable-editions) Desktop engineering | **Package installer and portable editions.** Produce a signed Windows installer and portable ZIP from the same validated application. Detect prerequisites, document installation scope and provide repair and removal. Check clean and managed Windows installations, offline sample launch, missing dependencies and paths with spaces. Compare every shipped file with the manifest. | T55 |
| [T57 · MOS-59](https://linear.app/mosesparadise/issue/MOS-59/t57-verify-automatic-update-eligibility-and-integrity) Release Engineering | **Verify automatic update eligibility and integrity.** Implement opt-in, policy-aware update checks against signed metadata. Show release notes and publisher, allow deferral and require confirmation before replacement. Reject wrong platform, channel, signer, version or digest. Refuse an unsolicited downgrade. Demonstrate no account data leaves the app and no active investigation is interrupted. | T55 |
| [T58 · MOS-60](https://linear.app/mosesparadise/issue/MOS-60/t58-rehearse-upgrade-rollback-and-removal) Operations and QA | **Rehearse upgrade, rollback and removal.** Exercise a successful upgrade, interrupted transfer, failed first launch, explicit recovery to a verified predecessor and uninstall. Test both package formats. Require fresh authentication after rollback. Clear stale local state and prove uninstall cleanup. Without a safe predecessor stop and present repair guidance. | T56, T57 |
| [T59 · MOS-61](https://linear.app/mosesparadise/issue/MOS-61/t59-g11-verify-the-signed-candidate) Release Engineering and Security | **G11 Verify the signed candidate.** Repeat the protected pipeline for each host and version under qualification. Lock included features and G10 evidence or an explicit omission list. Verify final hashes and recovery instructions. Match signed binaries, installer and portable archive to the candidate. Keep the artifacts private pending distribution authorization. Leave the existing GitHub draft unchanged. | T47, T58 |

**G11 decision.** Release Engineering and Security verify a reproducible release procedure, signed candidate, checksums and recovery on clean Windows devices. Hold unsigned, altered or unverified packages.

## Phase 12 Public beta and desktop version 1

**DES-12 · P0 · G12**

Run a controlled beta, triage findings and decide whether to release desktop version 1.0. Separate consent to test from permission to distribute. Admit only a signed G11 candidate with G9 evidence, a declared feature list and support coverage. Require approval before inviting participants or publishing anything.

| Work item | Delivery and acceptance | Depends on |
| --- | --- | --- |
| [T60 · MOS-62](https://linear.app/mosesparadise/issue/MOS-62/t60-prepare-beta-scope-and-support-materials) Product and Support | **Prepare beta scope and support materials.** Identify developers, architects and consultants for the first cohort. Prepare setup, consent, samples, limitations, privacy guidance, accessible feedback, support and withdrawal procedures. Record G7–G9 and G11 results plus G10 acceptance for included features or explicit P1 deferrals. Obtain beta authorization and confirm support coverage before invitations. | T59 |
| [T61 · MOS-63](https://linear.app/mosesparadise/issue/MOS-63/t61-run-a-staged-public-beta) Support and QA | **Run a staged public beta.** With separate approval, distribute the signed beta through the approved channel. Alternate equivalent cases with the current tool and retain at least ten attempts per tool including failures. Target at least 90% unaided completion, 90% accurate explanations of uncertainty, at least 30% faster median paired handoff and zero disclosures. Pause on a scope or integrity incident. | T60 |
| [T62 · MOS-64](https://linear.app/mosesparadise/issue/MOS-64/t62-triage-beta-feedback-and-requalify-fixes) Engineering and QA | **Triage beta feedback and requalify fixes.** Reproduce defects with synthetic fixtures where possible. Prioritize permission, correctness, reliability, keyboard and installer failures. Attach reviewed changes and regression evidence. Requalify affected gates and rerun signing and recovery for a changed package. Resolve blockers, repeat failed measurements and document residual risks with owners. | T61 |
| [T63 · MOS-65](https://linear.app/mosesparadise/issue/MOS-65/t63-rehearse-support-and-release-withdrawal) Operations and Support | **Rehearse support and release withdrawal.** Exercise escalation, incident communications, channel suspension, withdrawal of an affected build and verified restoration or safe stop. Update troubleshooting and known issues. Verify a named responder acknowledges an incident. Confirm withdrawal instructions work and feedback contains no trace text, tenant URLs or credentials. | T61 |
| [T64 · MOS-66](https://linear.app/mosesparadise/issue/MOS-66/t64-g12-decide-and-control-the-version-1-release) Product and Release Engineering | **G12 Decide and control the version 1 release.** Record the decision with Engineering, Security and Support for the exact build, scope and recovery owner. With separate publication authorization, distribute version 1.0 through the stable channel and verify a clean download. On hold, distribute nothing and record remediation. On approval, check signatures, release notes and onboarding, then record the support review. Never publish the evaluation draft. | T62, T63 |

**G12 decision.** Product, Security, Support and Release Engineering record the exact build, audience, support plan and go or hold decision. Distribution needs explicit authorization. Preserve the existing draft.

## Phase 13 Extensible Dataverse Studio platform

**DES-13 · P1 · G13**

After version 1.0, isolate a read-only module contract, prove it with Trace Explorer and a bounded pilot, and assess the remaining tools. Start after a positive G12 outcome and support review. Reuse only approved connection and read capabilities. Keep untrusted extensions and write access out of scope.

| Work item | Delivery and acceptance | Depends on |
| --- | --- | --- |
| [T65 · MOS-67](https://linear.app/mosesparadise/issue/MOS-67/t65-define-first-party-module-contracts) Architecture | **Define first-party module contracts.** After an authorized version 1.0 release and support review, specify versioned module identity, navigation, supported hosts, typed reads, capabilities, disposal and feature controls. Review supported and incompatible manifests. Reject arbitrary code loading, credentials, unrestricted Web API access and implicit write permission. | T64 |
| [T66 · MOS-68](https://linear.app/mosesparadise/issue/MOS-68/t66-implement-a-scoped-module-host) Platform engineering | **Implement a scoped module host.** Add a first-party catalog with a default-off switch per module. Route typed operations through the engine, aggregate read budgets and centralize cancellation and accessibility. Reject undeclared operations, stale generations, unknown versions and cross-module handles. Disabling a module cancels work and releases view state without affecting another investigation. | T65 |
| [T67 · MOS-69](https://linear.app/mosesparadise/issue/MOS-69/t67-prove-the-boundary-with-trace-explorer-and-a-sample) QA and Platform engineering | **Prove the boundary with Trace Explorer and a sample.** Adopt the contract for Trace Explorer and a fictional read-only example. Run both against the same scoped session and verify navigation, isolation and shutdown. Switch identity during concurrent reads. Both views clear. Disable the sample and confirm the existing correlation and inspector regression suite still passes. | T66 |

### Proposed modules

The next ten tasks produce specification briefs. Each proposal needs its own access review, bounded reads, retention policy and a way to disable it. A brief does not authorize implementation or live data access.

| Work item | Delivery and acceptance | Depends on |
| --- | --- | --- |
| [T68 · MOS-70](https://linear.app/mosesparadise/issue/MOS-70/t68-specify-plugin-explorer) Product and Architecture | **Specify Plugin Explorer.** Draft a separate read-only specification for plug-in assemblies, plug-in types, steps, filters and registered images. Define roles, data limits, retention and a rollout switch before any implementation. A restricted reader sees no secure configuration. A disabled step is labelled and no registration can be changed. Record a proceed, defer or reject recommendation. | T65 |
| [T69 · MOS-71](https://linear.app/mosesparadise/issue/MOS-71/t69-specify-metadata-explorer) Product and Architecture | **Specify Metadata Explorer.** Draft a separate read-only specification for tables, columns, relationships, localized labels and cache invalidation. Define roles, data limits, retention and a rollout switch before any implementation. Test missing labels, changed schema and restricted metadata. Scope the cache to the connected organization. Record a proceed, defer or reject recommendation. | T65 |
| [T70 · MOS-72](https://linear.app/mosesparadise/issue/MOS-72/t70-specify-data-explorer) Product and Architecture | **Specify Data Explorer.** Draft a separate read-only specification for explicit columns, bounded pages and filters for approved tables. Define roles, data limits, retention and a rollout switch before any implementation. Define field-level denial and paging tests. Exclude unrestricted scans, edits and bulk export. Record a proceed, defer or reject recommendation. | T65 |
| [T71 · MOS-73](https://linear.app/mosesparadise/issue/MOS-73/t71-specify-fetchxml-studio) Product and Architecture | **Specify FetchXML Studio.** Draft a separate read-only specification for a validated read-only query editor with explicit limits and previews. Define roles, data limits, retention and a rollout switch before any implementation. Reject unsupported constructs and over-budget requests before execution. Preserve row access restrictions. Record a proceed, defer or reject recommendation. | T65 |
| [T72 · MOS-74](https://linear.app/mosesparadise/issue/MOS-74/t72-specify-web-api-explorer) Product and Architecture | **Specify Web API Explorer.** Draft a separate read-only specification for a typed catalog of approved read operations and sanitized response views. Define roles, data limits, retention and a rollout switch before any implementation. Reject arbitrary hosts, writes and unrestricted URLs. Never expose authorization headers or grant token access. Record a proceed, defer or reject recommendation. | T65 |
| [T73 · MOS-75](https://linear.app/mosesparadise/issue/MOS-75/t73-specify-security-explorer) Product and Architecture | **Specify Security Explorer.** Draft a separate read-only specification for a least-privilege explanation of roles and effective access. Define roles, data limits, retention and a rollout switch before any implementation. Mark unavailable rights as unknown and test restricted readers. Exclude impersonation and privilege changes. Record a proceed, defer or reject recommendation. | T65 |
| [T74 · MOS-76](https://linear.app/mosesparadise/issue/MOS-76/t74-specify-solution-explorer) Product and Architecture | **Specify Solution Explorer.** Draft a separate read-only specification for solution components, layers and dependency inspection. Define roles, data limits, retention and a rollout switch before any implementation. Test missing dependencies and managed components. Exclude imports, exports, uninstall and solution writes. Record a proceed, defer or reject recommendation. | T65 |
| [T75 · MOS-77](https://linear.app/mosesparadise/issue/MOS-77/t75-specify-environment-comparison) Product and Architecture | **Specify Environment Comparison.** Draft a separate read-only specification for explicitly authorized comparison of selected metadata between two destinations. Define roles, data limits, retention and a rollout switch before any implementation. Require independent approval and isolation for each destination. Denial on either side stops the comparison. Exclude cross-organization joins on trace or business data. Record a proceed, defer or reject recommendation. | T65 |
| [T76 · MOS-78](https://linear.app/mosesparadise/issue/MOS-78/t76-specify-system-jobs-explorer) Product and Architecture | **Specify System Jobs Explorer.** Draft a separate read-only specification for bounded asynchronous job status and authorized correlation references. Define roles, data limits, retention and a rollout switch before any implementation. Handle expired or unrelated jobs without inventing links. Exclude cancel, resume, delete and retry actions. Record a proceed, defer or reject recommendation. | T65 |
| [T77 · MOS-79](https://linear.app/mosesparadise/issue/MOS-79/t77-specify-analytics-studio) Product and Architecture | **Specify Analytics Studio.** Draft a separate read-only specification for aggregate views with clear metric definitions and drill-down to a permitted population. Define roles, data limits, retention and a rollout switch before any implementation. Compare counts and percentiles to a fixed authorized query. Label incomplete data and avoid background collection. Record a proceed, defer or reject recommendation. | T65 |

### Platform review

| Work item | Delivery and acceptance | Depends on |
| --- | --- | --- |
| [T78 · MOS-80](https://linear.app/mosesparadise/issue/MOS-80/t78-g13-review-the-platform-and-prioritize-modules) Product, Architecture and Security | **G13 Review the platform and prioritize modules.** Review the host tests and all ten module briefs. Rank the proposals by user value, operating cost, data access and risk. Assign an owner and next review to each selected proposal. Sign the contract version or hold it. Record all module dispositions and require an independent scope, security review and implementation backlog for each selected tool. | T67, T68, T69, T70, T71, T72, T73, T74, T75, T76, T77 |

**G13 decision.** Architecture, Security and Product approve a versioned contract and an evidence-based shortlist. Each additional module needs its own approved specification before development.

## Worked desktop acceptance examples

Run these checks on the recorded build and capture expected and observed outcomes. Fixtures establish reproducible behavior. Only authorized live comparisons establish real identity, permission and correlation results.

| Scenario | Action | Expected result |
| --- | --- | --- |
| Host comparison · T29 | In each edition open Sales UAT, run the sample trace and then change to Service QA. | Sales shows four executions across three requests and a 225 ms span. Service shows only its own two executions for the reused ID. |
| Discovery · T37 | Choose Microsoft sign-in in a configured app. Test cancellation, then return after MFA and confirm a sandbox. | Cancellation leaves no connection. The accepted identity and destination match administrator records. The normal path asks for no URL or IDs. |
| Isolation · T39 and T40 | Delay a detail read, switch user, then request the old trace directly. | No prior text appears. The old handle fails. A summary-only user receives no diagnostic body. Denied users cannot investigate. |
| Correlation · T42 and T43 | Expand a known depth-three match, replay duplicate pages and remove a possible parent. | Every available authorized row appears once. Peers stay peers, the hit remains selected and unsupported callers remain unresolved. |
| Reader · T44 and T46 | Inspect an allowed long message, navigate frames at 200% zoom and expire the session while a request is pending. | Text stays literal and masked. Keyboard and screen reader users can identify changes. Expiry clears content and rejects the late response. |
| Updates · T57 and T58 | Alter a test package and interrupt a valid update. | Verification rejects the altered package. A compatible verified predecessor recovers or the app stops and offers repair. No previous session returns. |
| Extensions · T67 | Disable a sample module during a read and attempt to use its handle from Trace Explorer. | The read is cancelled and the handle refused. Trace Explorer remains usable within its own authorized scope. |

## Hosted delivery and the original v4 baseline

[G0 passed](../specs/001-trace-explorer/phase-0/README.md#decision-log) on 29 December 2026. The [external Linux VPS](../specs/001-trace-explorer/phase-1/hosting.md) applies to hosted delivery. Phases 1–6 have synthetic engineering evidence. G1–G5 remain open and [G6 is on hold](../specs/001-trace-explorer/phase-6/decision.json). The [14 blockers](../specs/001-trace-explorer/phase-6/defects.json) still require hosted evidence or decisions. Keep the five hosted flags off and the existing draft release unpublished.

[Sandbox preparation](https://linear.app/mosesparadise/issue/MOS-5), [delegated identity](https://linear.app/mosesparadise/issue/MOS-7) and [permission verification](https://linear.app/mosesparadise/issue/MOS-9) remain open in the original project. Preserve their status until the corresponding evidence is reviewed. A desktop gate cannot close a hosted gate.

The following sections retain the original planning windows, dependencies and examples for the 16 baseline requirements, 28 tasks and 32 scenarios. The Decision column names the outcome sought at each hosted gate. Only G0 has passed.

### Original hosted planning sequence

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

### Original hosted planning assumptions

Assume two client engineers, two service or platform engineers and one test engineer, with part-time product, design, security, operations and Dataverse administration support. Parallel work depends on availability. Reestimate after G0 and after the first real sandbox checks at G1.

The hosted pilot requires all 11 baseline P0 requirements. Hosted general release adds four P1 requirements. LAB-01 protects the local reference. Keep raw reveal, live export, write operations and telemetry collection outside the release unless a separate specification is approved.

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

For the hosted track the repository keeps product intent in `docs/product-requirements.md`, architecture in `docs/technical-design.md` and the work sequence in `docs/implementation-plan.md`. Use `specs/001-trace-explorer` for the specification, examples, backlog, verification ledger and reusable templates. The v4 application remains the reference until a candidate proves parity.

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

The hosted critical path runs from identity verification through query reconciliation, protected inspection and pilot approval. In parallel, client engineers can build against approved synthetic contracts, QA can automate adverse examples, and operations can prepare the staging environment. These activities reduce waiting time without bypassing gates.

| Risk | Decision and mitigation | Owner and deadline |
| --- | --- | --- |
| Consent or sandbox delay | Confirm two sandboxes and a denied user. Continue fixture work while waiting. Hold real integration approval. | Environment owner by G1 |
| Several directories | Name the pilot directory and allowed profiles. Validate each added directory independently. Disable unverified entries. | Identity owner by G1 |
| Diagnostic exposure | Define the field allowlist, masking corpus and audit retention. Keep raw reveal and live export off. | Security by G1, recheck G3 |
| Incomplete or coarse data | Verify retention, timing precision and expected gaps with a controlled operation. Preserve unknowns. Leave live inference off without calibration. | Dataverse lead by G3 |
| Slow or throttled reads | Baseline service protection behavior and agree on operational pause thresholds. Reduce parallelism or query breadth when necessary. | Operations by G4 |
| Personal data in views | Decide owner scope, storage, deletion and permissible criteria. Exclude free-text trace bodies and credentials. | Product and privacy by G5 |
| Test or staffing uncertainty | Reestimate from G0 and G1 throughput. Move dates or revise scope formally. Keep safety criteria intact. | Delivery lead each gate |

### Hosted Phase 1 working session

Name the sandbox and VPS owners, confirm the first denied-access example, and arrange the [T04 access matrix](../specs/001-trace-explorer/phase-0/access-request.md). Reproduce the stock scenario and the ambiguous caller case with a support engineer. Record the difference between observed and inferred relationships.

Longer retention, external telemetry, distributed tracing and administrative writes remain outside the approved hosted scope. Desktop packaging follows G11. Proposed modules follow G13 and require individual decisions.
