# T39 · Candidate desktop trace policy

**Live status · HOLD.** Security and the environment owner must approve this design, device controls and provisioning method before deploying a policy. G8 stays open. The [tests](../../../desktop/Studio.Engine.Tests/TraceEntitlementTests.cs) use fictional inputs and in-memory security descriptors. They do not install a registry value or establish that a device is managed.

This policy restricts what the shared desktop engine can display. Dataverse must still authorize each delegated request. A local policy cannot restrict direct access through other clients or protect against a device administrator changing the executable or system clock. If a user must never have source-level access to a field, enforce that restriction at the service or exclude the user until an approved control exists.

## Configure an approved Windows test device

1. Use a managed Windows 11 25H2 x64 device with a trusted clock and a standard user. Verify the reviewed package and the [private sandbox matrix](sandbox-readiness.md). Obtain all six identifiers below from independent, protected records. Never use aliases, email addresses or renderer input as identity evidence.
2. Through approved machine policy management, secure the 64-bit registry key `HKLM\SOFTWARE\Policies\DataverseStudio\TraceAccess\v1` and its ancestors against replacement. Require Local System or built-in Administrators as owner of `v1`. Give at least one of those principals permission to set values. Allow other principals at most read access. Include inherited rights in the review. Missing or null access lists, unfamiliar grants and delegated writers fail closed. The engine only reads machine policy.
3. For each permitted account and organization, build this exact UTF-8 string without a BOM, spaces or newline.

   ```text
   client|tenant|subject|organization|user|origin
   ```

   Use the public application ID, resource directory ID, Entra subject object ID in that directory, Dataverse organization ID and delegated Dataverse user ID in order. Format all five as nonzero lowercase hyphenated GUIDs. End with the validated lowercase commercial HTTPS sandbox root including one trailing slash. No port, path, query or fragment is permitted.
4. Compute the SHA-256 digest and encode it as 64 uppercase hexadecimal characters. Use it as the registry value name. The digest binds the lookup to all six fields. It does not sign or encrypt the grant. Protect the policy inventory as sensitive metadata.
5. Store exactly one `REG_SZ` for that name with this format. Repeat the same uppercase digest in the last field.

   ```text
   role|validFromUtc|expiresUtc|digest
   ```

   Use exactly `masked` for the approved reader or `summary` for the restricted account. Leave the denied account without a value. Timestamps must use UTC whole seconds in `yyyy-MM-ddTHH:mm:ssZ` format. The interval includes its start and excludes its end. It must be positive and at most one hour long. The engine caps the active investigation at the original grant expiry even if a later policy extends the window. Never store a token, credential or trace in policy. Repeat the process independently for each sandbox.

## Rehearse, revoke and clean up

Verify all three shells against the [sandbox checklist](sandbox-readiness.md). Confirm a missing value, a copied grant under a different name, wrong type, expired window or unreadable key cannot authorize an investigation. Verify a summary-only account cannot request a diagnostic body directly. Verify the reader receives only masked text. No grant enables original text. There is no user registry, environment, browser or non-Windows fallback.

Remove the approved reader's value during a delayed read. Confirm the change has reached the device and that the engine discards the result and invalidates access. Test Dataverse privilege withdrawal separately. Disconnect, remove temporary values through the same management system, verify removal and record sanitized outcomes with a protected evidence reference.
