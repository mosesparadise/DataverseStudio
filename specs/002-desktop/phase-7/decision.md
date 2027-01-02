# ADR-07 · Windows host for the desktop pilot

**G7 approved · 2027-01-02 · DES-07 · T34 · [MOS-36](https://linear.app/mosesparadise/issue/MOS-36/t34-g7-select-a-provisional-windows-host)**

The project owner approved G7 on behalf of Product and Engineering against the reviewed [de884a0](https://github.com/mosesparadise/DataverseStudio/commit/de884a095cdf607bc1feb3ac124ed6f7cec98d7b) baseline. This decision covers the desktop pilot. It leaves the [G0 hosted decisions](../../001-trace-explorer/phase-0/decisions.md), the open G1–G5 checks and the G6 hold in place.

## Approved pilot decision

Use **WPF with Evergreen WebView2** as the primary Windows application. Maintain **Avalonia and Electron** as fallback applications. The minimum is **Windows 11 25H2 x64**. Test serviced Pro and Enterprise devices and qualify newer Windows releases before adding them to the support list.

Keep building, testing and supporting all three applications across subsequent phases. Reducing support or retiring any one of them requires the project owner's explicit approval. Selecting a default at G8 does not retire the other applications. No edition is approved for production.

A consultant should be able to use the same Trace Explorer, correlation rules, sample and Microsoft sign-in flow across candidates. Changing the shell must preserve the shared client and .NET engine, their private startup protocol, delegated read-only access, masking and per-environment isolation. Keep the engine and its launch capability outside page code. A replacement shell starts a new engine and a fresh session.

### Decision rationale

The [comparison and raw measurements](comparison.md) put WPF at 77.50, Electron at 76.55 and Avalonia at 68.80 out of 100. The 0.95-point lead is too small to establish a general winner. WPF assumes the organization maintains Evergreen and prefers an established Windows control. The Windows 11 floor limits the first qualification matrix to a common serviced release across the two target editions. Client compatibility at that floor remains unverified. Only a Windows Server 2025 runner has supplied automated Windows evidence.

| Candidate | Reason to use it | Concern and follow-up |
| --- | --- | --- |
| WPF | The standard WebView2 integration has the lowest Windows-specific integration burden. The browser can receive patches independently. Native keyboard zoom and focus were observed. | Require a current Evergreen runtime. Repeat first launch and reader focus tests on managed client devices. The first synthetic process took 7.24 seconds to reach sample entry. |
| Electron | Fastest observed median startup and smallest combined working set. It can deploy where a shared WebView2 runtime is unavailable. | Largest ZIP. Assign an owner and update turnaround for Chromium, Node and Electron. Validate a user-facing 200% zoom path. Its device-scale test alone does not qualify that path. |
| Avalonia | Smallest ZIP and a .NET shell with a Linux evaluation path. | Resolve the high short-window idle CPU observation, toolbar accessibility report and custom WebView integration risk. The original child-window failure was corrected before scoring. |

**Counterargument.** Teams prioritizing startup, low process memory or consistent rendering across operating systems may prefer Electron. Confirming Electron user zoom alone would reverse the numeric order under the current weights. Revisit the choice if device policy prevents Evergreen servicing or the live comparison materially changes the evidence. The approval expanded the original Electron-only fallback recommendation to include Avalonia. No dissent was recorded.

## Installation, fallback and reversal

1. Use complete, matched, checksum-verified unsigned packages only for controlled evaluation. Use the [corrected comparison set](baseline.json) for reproduction. Leave the existing GitHub release in draft. No signing keys, live credentials or customer data belong in comparison jobs.
2. Verify the managed device can run a serviced Evergreen runtime, a self-contained .NET 10 child process, WebView2 in a private profile and local loopback communication. Require the system browser for live sign-in. Confirm the organization permits direct access to the underlying fields on the workstation.
3. Choose a fallback explicitly. Avalonia also requires Evergreen on Windows. If Evergreen cannot be installed or serviced, stop the affected startup and explain remediation. Electron can run with its bundled browser after endpoint-policy, patch ownership and access review. Never silently switch hosts, inherit another host's session or use an alternative to bypass a denied account or environment.
4. Block a host from deployment if access or isolation fails or the engine remains usable after exit. Keep maintaining and retesting the affected host. Hold selection if no candidate is safe. A fallback requires its own successful checks. If the preferred candidate fails, document the failure and obtain a revised decision before changing the default.
5. Distribution requires later signed-package, installation, update and rollback qualification. Roll back the whole application to a previously approved signed version, invalidate the session and reconnect. With no approved version, withdraw the candidate. The hosted track has its own release decision.

## Decision record

| Review | Status and evidence to record |
| --- | --- |
| Product · G7 | Approved 2027-01-02. WPF with WebView2 is primary. Avalonia and Electron are fallbacks. Windows 11 25H2 x64 is the minimum. |
| Engineering · G7 | Approved 2027-01-02. Maintain all three applications. The [trust review](trust.md) and synthetic results leave client qualification and live verification open. |
| Environment owner and Security · G8 | Pending provisioning. Repeat the [live cases](test-matrix.md) for all three hosts. Resolve or record exclusions and sign the two-sandbox identity, denial and isolation matrix. |
| Product · G8 | Pending the signed comparison. Review the three native results and confirm the default host in [MOS-43](https://linear.app/mosesparadise/issue/MOS-43/t41-g8-confirm-live-connectivity-and-the-default-host). |

G7 authorizes continued engineering on all three applications. G8 requires separate live evidence and a default-host decision. Beta and production publication require separate authorization.
