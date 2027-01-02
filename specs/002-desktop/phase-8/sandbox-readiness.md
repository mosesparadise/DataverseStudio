# T36 · Desktop sandbox readiness

**Live status · HOLD.** Provisioning and the authorized test window are pending. This checklist defines expected results. No tenant, consent, user or Dataverse operation has been verified. Keep G8 open. The [offline checks](README.md) use fictional data. Never substitute their identifiers, counts or timings for the owner's live expectations.

## Prepare a protected test record

- [ ] The environment owner records the approved UTC window, permitted operations, test lead, stop contact, revocation authority, cleanup deadline and retention policy. Reuse [MOS-5 arrangements](../../001-trace-explorer/phase-0/access-request.md) only with explicit authorization for direct desktop access.
- [ ] In the Power Platform admin center, create or select two distinct, enabled commercial Dataverse Online sandboxes in the approved directory. Use the aliases `sales-uat` and `service-qa`. Verify type, HTTPS root, directory, region, organization ID, logging mode and cleanup schedule privately. Keep production excluded.
- [ ] Review [publisher registration](../../../desktop/PUBLISHER-SETUP.md), enterprise application, delegated consent, assignments, MFA and device policy. Confirm the publisher identity on each package. Arrange a missing-consent test without changing unrelated grants. Record the baseline permissions before any approved temporary change.
- [ ] Provision three separate test accounts. Check effective Dataverse privileges including team grants, sandbox membership and the [desktop field policy](access-policy.md). Record the expected Dataverse user ID for each account and organization separately from its Entra identity. A desktop summary-only policy must be enforced in the engine before any diagnostic read. If unavailable, hold that case.
- [ ] Independently confirm an additional absent trace ID in each sandbox. Both permitted identities must receive a successful empty result when querying that ID. Do not delete traces to force an empty result.
- [ ] The owner generates independent test operations in each sandbox using synthetic business records outside Studio. Include peer plug-ins, nested requests at different depths and a known failure. Independently query the same UTC interval under each permitted identity. Preserve expected trace IDs, correlations, request groups, operations, depth, failure markers and any capture gaps in the protected record before testing. An administrator's broader visibility cannot establish a restricted reader's expected rows.

## Repeat on WPF with WebView2, Avalonia and Electron

Use the [approved device matrix](../phase-7/test-matrix.md), isolated test sessions and the same reviewed build. Use the [synthetic role and sandbox labels](README.md#t36--independent-sandbox-expectations) as aliases for the private mappings. Verify MFA return, directory and discovery before explicit selection. Compare `WhoAmI` organization and delegated user against the private record before accepting a trace probe.

| Case | Expected result |
| --- | --- |
| `reader` on both sandboxes | Only approved destinations are eligible. Verify each binding independently. An authorized empty read succeeds. For the known operation, match the owner's visible rows and inspect only masked diagnostics. |
| `summary` on both sandboxes | Summaries and authorized empty reads are permitted. Neither the UI nor a direct engine request returns a diagnostic body. A denied optional settings read leaves coverage unknown. |
| `denied` on both sandboxes | Allow sign-in and organization verification, withhold Plug-in Trace Log read access. Deny activation before any investigation. |
| Cancel, missing consent or wrong directory | No active connection or previous investigation. Restore authorization and verify a fresh sign-in. |
| Switch during a delayed read | Switch from `sales-uat` to `service-qa`, then repeat with a change from `reader` to `summary`. Discard the previous results, details and handles. A late response cannot restore them. |
| Revoke, disconnect and recover | The owner withdraws the test reader's trace privilege. Once effective, the next denied read clears the investigation. Restore the approved role, verify a fresh connection and disconnect. No prior session can resume through the browser or a fallback shell. |

## Stop, clean up and review

Stop immediately on unexpected identity, routing or disclosure. Disconnect all affected apps, revoke affected sessions, notify the designated owner and hold further reads until reviewed. On completion or expiry, restore baseline roles and consent, remove temporary assignments, revoke test sessions and have the owner clean up test records under the approved policy. Confirm cleanup and retest affected cases.

In the protected record capture host, package digest, device, UTC time, alias, role, expected and observed outcome, pass/fail/blocked, defect and cleanup reference. Keep real identifiers, URLs and trace content out of source control, CI and Linear. Never record credentials or tokens. Share only sanitized results and protected references. The environment owner and Security sign the live matrix before Product confirms the default at [T41](../../../docs/implementation-plan.md#phase-8-microsoft-sign-in-and-dataverse-connectivity).
