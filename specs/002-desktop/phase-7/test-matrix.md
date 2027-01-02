# DES-07 · Windows qualification matrix

[ADR-07](decision.md) sets Windows 11 25H2 x64 as the minimum. Keep WPF with WebView2, Avalonia and Electron in the test matrix until the project owner explicitly approves a change. **No Windows client edition is qualified for release.** The automated evidence below covers the [pinned Windows x64 packages](baseline.json) with synthetic data. Do not use the older draft assets as substitutes.

## Device coverage

| Device or condition | Hosts | Status | Required result |
| --- | --- | --- | --- |
| Windows Server 2025 x64, build 26100, 1024 × 768, 96 DPI, four logical processors | All three | Automated synthetic evidence only | Same account, display, engine and sample. No orphaned processes. Server is a test runner only. |
| Managed Windows 11 Pro 25H2 x64, fully serviced | All three | Approved minimum, qualification pending | Standard-user startup, keyboard, pointer, browser return, tenant policy and lifecycle checks pass. |
| Managed Windows 11 Enterprise 25H2 x64, fully serviced | All three | Approved minimum, qualification pending | Repeat under managed browser, application-control and endpoint policies. Verify private profile creation and cleanup. |
| Newer serviced Windows 11 Pro or Enterprise x64 build | All three | Pending per version | Repeat the minimum-client matrix before adding support. |
| Evergreen absent, outdated or blocked | WPF, Avalonia, then Electron separately | Pending | Provide actionable remediation without unsafe navigation. No automatic fallback. Evaluate Electron only where policy permits. |
| Windows 10, older Windows 11, x86, ARM64, Linux and macOS | None in pilot | Outside pilot | Require a new support decision and native qualification. No inference from build availability. |

## What passed and what remains

| Case | WPF | Electron | Avalonia | Evidence or follow-up |
| --- | --- | --- | --- | --- |
| T29 · matched packages and synthetic correlation | Pass | Pass | Pass after manifest fix | [All three Windows walkthroughs](https://github.com/mosesparadise/DataverseStudio/actions/runs/53194479785). Sales UAT 4 executions, 3 requests, 225 ms. Service QA 2 executions. |
| T30 · fresh launch, idle, normal and forced close | Pass | Pass | Pass with CPU concern | [Raw process inventory](lifecycle.json). Repeat first launch and sustained idle measurements on each client device. |
| T31 · local boundary and listener shutdown | Pass | Pass | Pass | [Negative tests and host review](trust.md). No unauthorized read and no usable listener after exit. |
| T32 · native focus, search, Tab and Escape | Pass at 100% and 200% | Pass at 1× and 2× device scale | Pass at 100% and 200% | [Stable focus check](https://github.com/mosesparadise/DataverseStudio/actions/runs/53201361816/job/164749027247). Repeat on physical devices given an [inconsistent earlier run](comparison.md). An [Avalonia retest](https://github.com/mosesparadise/DataverseStudio/actions/runs/53205149404/job/164761002843) also exposed duplicate controls in the accessibility tree. Check focus within the active document. |
| T32 · pointer selection, scroll and delayed switch | Shared UI pass | Native and shared UI pass | Shared UI pass | [Six equivalent viewport runs](https://github.com/mosesparadise/DataverseStudio/actions/runs/53198840220). WebView2 native pointer and scroll offsets remain open. |
| T32 · user zoom controls | Keyboard pass | Pending | Keyboard pass, toolbar pending | Recheck actual user controls. A [repeat](https://github.com/mosesparadise/DataverseStudio/actions/runs/53203372987/job/164755395985) observed no Avalonia enlargement from the inline panel. The repeatable check targets the focused dialog and requires two consecutive doubled height measurements of the fixed 32 CSS pixel search field at 96 DPI. The dialog header button changes its CSS height on short displays. Verify both surfaces on client devices. Device scale alone cannot establish usable zoom. |
| Assistive technology, device policies, renderer crash and recovery | Pending | Pending | Pending | Run the client checks below and retain only sanitized results. |
| G8 · delegated live comparison | Pending | Pending | Pending | Requires publisher setup and approved sandboxes. Synthetic checks cannot close G8. |

### Client checks before claiming support

1. Record OS edition, build, architecture, package digest, runtime version, display scale and policy class. Use the same non-administrator session for all three hosts. Use the [T30 procedure](README.md#t30--windows-startup-idle-use-and-shutdown) and record the first process separately. Report repeated orphans or a surviving listener as a blocker.
2. Follow the [reader walkthrough](README.md#t32--native-reader-and-accessibility) with a keyboard, physical mouse and screen reader. At 100% and 200% zoom verify initial focus, Tab and reverse Tab, frame search, selection, wrap, scroll and Escape. Repeat on a high-DPI display and across displays. Recheck the Avalonia toolbar and Electron zoom path. Announcements should identify the active scope, selected execution, search count and reader controls.
3. Force a renderer failure during a synthetic investigation and an engine exit while the reader is open. Verify no accessible stale detail, no automatic reconnect and a clear recovery message. Check cleanup while a warning is displayed and after dismissal. Reopen and require a fresh session.
4. Record pass, failure or pending per device and host. Link the reviewed revision, synthetic reproduction, owner and retest result. Keep personal identifiers, tokens, raw traces and screenshots with customer content out of the evidence.

### G8 live comparison after provisioning

Run [T41](../../../docs/implementation-plan.md#phase-8-microsoft-sign-in-and-dataverse-connectivity) on WPF, Electron and Avalonia with the same publisher configuration, two approved sandboxes, two permitted accounts with different entitlements including a restricted account, and a denied account. Include an empty authorized read. Verify system-browser MFA return, discovery, explicit selection, organization and user binding, trace access and a known correlation. Switch during a pending read, revoke permission and sign out. Require an empty prior workspace and denied reads in every disallowed case. Record any deployment exclusions and continue remediation and testing for the affected application. The environment owner and Security sign the live matrix. Product confirms the default host separately. Keep the hosted G1–G6 evidence independent.
