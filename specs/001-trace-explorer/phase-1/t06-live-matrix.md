# T06 · Verify delegated Dataverse access

**ENV-01 · SEC-01 · [A01 and A02](../acceptance.feature) · G1**

Blank record for two approved sandboxes. [T05 checks](t05.md) and synthetic tests provide separate evidence.

## Before testing

- Confirm the [authorized window, identities](../phase-0/access-request.md), rollback owner, previous image and configuration. Use the [private HTTPS deployment](../../../deploy/vps/README.md), one Entra tenant, one Web registration, the exact Studio `/signin-oidc` callback, valid certificate and delegated Dynamics CRM `user_impersonation` consent.
- Privately confirm each expected Dataverse `OrganizationId` and `UserId` with the owner. Distinguish these from Power Platform environment and Entra object IDs. Arrange an empty sandbox without deleting traces.
- Use separate browser profiles for Reader A (A and B), Reader B (A only, settings withheld) and Denied (A sign-in and selection allowed, trace read denied). For each authorized test alias, add both readers to the appropriate Studio operator and investigator lists. Give the denied Dataverse user Studio investigation permission on A to isolate the Dataverse denial. Separately test an operator excluded from the investigator list. Check effective team grants. Use synthetic records only.

## Run each case

1. On the approved Studio origin, expect `GET /healthz` to return 200 and anonymous `GET /api/v1/session` to return 401. Sign in through `/auth/login`. After `/signin-oidc`, verify the operator, authorized aliases, null `activeScope` and disabled capabilities.
2. Use a [same-origin client](../contracts/README.md). Each POST requires the browser’s cookie and exact Origin, the latest session response’s `X-CSRF-Token` header and its `generation` value as `X-Studio-Generation`. Keep these in memory only.
3. Send `POST /api/v1/connections` with only `{"profileKey":"<approved-alias>"}`. For an allowed alias, 202 starts verification and revokes prior scope. Navigate once to the returned `/auth/continue` path, select the intended Microsoft account and let Entra return to `/signin-oidc`.
4. Repeat `GET /api/v1/session`. Compare the profile and account privately. Verify directory and account checks, then `WhoAmI` organization and user binding before probing at most one trace ID. Optional settings cannot establish historical coverage. No trace text or access token may appear in the session.
5. After denial, confirm no active scope, access or fallback. If authenticated, use fresh headers for `POST /api/v1/disconnect` without a body. Expect 204, then 401 on the session read. Microsoft sign-in may persist.

## Evidence matrix

Copy into the restricted test record. Use **Pass**, **Fail** or **Blocked** with a reason if unavailable. Record aliases, HTTP outcomes, identity match or mismatch and a protected reference. Exclude real identifiers, URLs, credentials, headers, cookies, raw captures and trace content.

Build digest ______ · UTC window ______ · Test owner ______ · Change reference ______

| Case | Exercise | Expected result | Observed and reference | Result |
| --- | --- | --- | --- | --- |
| A01 | Reader A → A | Account and organization match, trace probe succeeds, investigation enabled | | |
| A01 | Reader A → B | Second organization and corresponding user match, no A scope retained | | |
| A01 | Reader B → A, settings denied | Trace probe succeeds, logging setting and capture coverage both unknown, B absent from catalog | | |
| A01 | Approved reader → empty sandbox | Successful zero-row probe permits activation | | |
| A02 | Denied → A | Sign-in and organization check succeed, trace read denied, no activation | | |
| A02 | Owner-approved wrong expected organization ID on an isolated test instance | Mismatch stops before trace read. Keep the approved origin unchanged and restore configuration immediately | | |
| A02 | Approved wrong-directory test account at Microsoft selection | Tenant policy or Studio rejects the account, no activation. Never enable an extra directory for this test | | |
| A02 | Reader B requests excluded alias B from a disconnected session | Selection denied before a Dataverse request | | |
| Recovery | Cancel Microsoft selection, then reconnect, then disconnect | Cancellation leaves no active scope, fresh verification succeeds, disconnect revokes Studio access | | |

## Stop and restore

Stop immediately for misrouting, unexpected access or disclosure. Disable the affected profile or service, revoke affected sessions, notify the incident owner and follow [VPS recovery](../../../deploy/vps/README.md#launch-and-recover). Restore approved settings, remove temporary grants and repeat permitted and denied cases. Keep the service disabled if recovery cannot be verified.

Cleanup and retest reference ______ · Environment owner review and date ______ · Security review and date ______

Record [G1](../../../docs/implementation-plan.md#4-phase-1-verified-connections-and-access) separately after T07 and T08 supply switching, stale-response isolation, revocation and field permission evidence.
