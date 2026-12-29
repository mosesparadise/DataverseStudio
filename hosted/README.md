# Dataverse Studio hosted service

The approved [Linux VPS architecture](../specs/001-trace-explorer/phase-1/hosting.md) runs the .NET 10 service behind Caddy. The [deployment guide](../deploy/vps/README.md) covers the container, HTTPS, isolated settings, certificate permissions, operating checks and rollback. The [v4 prototype](../v4/README.md) stays separate.

## T05 · Operator authentication and catalog

**ENV-01 · G1 · Platform** · [Plan](../docs/implementation-plan.md#4-phase-1-verified-connections-and-access) · [Draft contract](../specs/001-trace-explorer/contracts/README.md)

Use a single test directory and web registration for the initial pair of sandboxes. Supply a separate configuration for each deployment. No identity, certificate, secret or private catalog belongs in source control. The browser cannot choose an authority, origin, redirect destination or credential reference.

| Request | Behavior |
| --- | --- |
| `GET /healthz` | Check the HTTPS origin and operator certificate readiness. No environment details are disclosed. |
| `GET /auth/login` | Begin an Entra authorization code challenge with PKCE. Use a fixed callback and a five-minute sign-in window. |
| `/signin-oidc` | Validate signature, issuer, audience, state, nonce, tenant and subject. Issue an encrypted host-only operator cookie and return to the Studio workspace. |
| `GET /api/v1/session` | Return 401 for an unauthenticated operator. An authenticated operator receives only their permitted display metadata. A disconnected session has no active organization or trace capabilities. |

The API returns `Cache-Control: no-store` and issues a separate anti-forgery value in `X-CSRF-Token`. Sign-in changes the generation. The operator cookie expires after an hour without sliding renewal. A process restart invalidates the ephemeral data-protection keys. Do not scale to several replicas without a separate shared state and key design.

### Configuration contract

1. Start with the [synthetic profile fixture](Studio.Catalog.Tests/catalog.fixture.json) and [deployment variable template](../deploy/vps/settings.env.example). Replace all placeholders privately. Mount the catalog and certificates on protected storage. Never use synthetic identities for live traffic.
2. Supply the approved Dataverse origins independently of the catalog file. Each exact, lowercase HTTPS origin must be a commercial organization endpoint without a trailing slash, path, port or user information. Startup rejects duplicate keys or organizations, mismatched registrations, unapproved origins, unknown properties and unavailable or invalid credentials.
3. Key operator grants by verified directory and Entra object ID. Use only unmapped claims from the authenticated cookie scheme. Empty grants authorize nobody. Check the exact profile key on every new selection. Return only the four display fields in the [session example](../specs/001-trace-explorer/contracts/examples/success.json). Do not serialize routing data or secrets.
4. Change the registration, certificates and allowlist as a reviewed unit. Restart the host to load a new snapshot. Only a server-provided certificate alias can refer to the mounted PFX. If a profile certificate expires, its target becomes unavailable. Operator certificate expiry stops service.

### Verification

Run from the repository root with .NET 10 and NuGet access for the initial restore.

```sh
dotnet restore hosted/Studio.slnx --locked-mode
dotnet test hosted/Studio.slnx -c Release --no-restore
dotnet list hosted/Studio.slnx package --include-transitive --vulnerable
```

The catalog suite checks the two operators, missing and duplicate identities, mismatched scope, configuration limits, credential availability and response shape. The web suite uses production middleware with a local synthetic issuer, temporary RSA certificates and an in-process server. It exercises valid and invalid signed callbacks, PKCE, the cookie, host and proxy checks, and authorization before any catalog release. CI also builds the production image and runs the [TLS smoke test](../deploy/vps/smoke.sh) with a disposable CA.

**Scope of this evidence.** These tests do not prove tenant consent or Dataverse permissions. The [A01 and A02 scenarios](../specs/001-trace-explorer/acceptance.feature) exercise delegated identity, organization and trace privilege checks under T06. G1 requires the approved sandbox matrix and separate environment-owner and security review.

## T06 · Delegated connection

Use the registration above with delegated Dynamics CRM `user_impersonation` permission and organization consent. Each selection requires a new account decision. The service accepts a profile alias only, resolves the configured directory and resource, then validates the selected identity independently. See the [synthetic evidence](../specs/001-trace-explorer/phase-1/t06.md) and [live test template](../specs/001-trace-explorer/phase-1/t06-live-matrix.md).

1. Read `GET /api/v1/session`. Keep the generation and the response's `X-CSRF-Token` in memory. Supply them as `X-Studio-Generation` and `X-CSRF-Token` on each same-origin POST.
2. Submit `POST /api/v1/connections` with a JSON object containing only `profileKey`. Successful selection invalidates the old scope immediately. On 202, navigate once to `/auth/continue` before the returned deadline. Do not follow any other destination.
3. After account selection, the service performs a certificate-backed code exchange. A verified callback triggers `WhoAmI`, a one-ID trace privilege probe, and an optional logging-setting lookup. All three are read-only. A refused setting leaves the current setting unknown. Historical capture coverage stays unknown in all cases.
4. Reload the session. Check the verified alias, account and organization. Discard all previous headers, cursors, notes and data. A failed selection never restores a previous connection. Get a fresh session before retrying.
5. To leave Studio, use `POST /api/v1/disconnect` with current headers and no body. This revokes the server generation, cancels verification and expires the Studio cookie. It does not sign the user out of Microsoft.

The pending attempt lasts at most five minutes. The active ticket ends at the earlier of delegated token expiry and one hour. The process keeps the delegated access token encrypted under a purpose specific to the registration, operator, profile, organization and Dataverse user. Tokens and private identifiers never enter the catalog projection. Keep proxy request logging off because the fixed callback uses query response mode. Do not record or share callback URLs. The single-instance registry is bounded and lost on restart.

## T07 · Browser workspace

The production image builds [the React and Fluent UI client](client/) with Node.js 24, then copies the compiled bundle into the ASP.NET runtime image. Only the entry document and flat files with approved asset names are served. The browser never receives a service credential. To run the [synthetic switching tests](../specs/001-trace-explorer/phase-1/t07.md) from the repository root, use an isolated checkout.

```sh
cd hosted/client
npm ci --ignore-scripts
npm test
npm run build
npx playwright install chromium
npm run browser
```

The tests run a private Vite preview on loopback port 4173. Set `CHROMIUM_PATH` to an installed Chromium executable to use it instead of Playwright's downloaded browser. Vite preview serves static files only. A test route supplies each synthetic session. Use the [VPS container](../deploy/vps/README.md) to run the complete service. For a local .NET publish, copy the contents of `hosted/client/dist` into the published `wwwroot` directory before starting the application.

Choose an environment by tenant, type or label. Confirm the account, organization, production designation and current tracing setting on the connection panel. A different Microsoft account requires a fresh selection. Disconnect ends Studio access in all tabs of this browser profile. Use different browser profiles for concurrent identities. Trace search and inspection have separate delivery gates.

## T08 · Server permissions

Each catalog profile needs explicit `operatorIds` for visibility and `investigatorIds` for activation. Only a subset of investigators may have `maskedReaderIds`. Missing optional grants deny the corresponding capability. Migrate the private catalog and restart Studio after any permission change. The delegated user also needs current Dataverse trace access. See the [field, masking and denial report](../specs/001-trace-explorer/phase-1/t08.md).

A browser that returns to the foreground sends its current generation to `GET /api/v1/session`. The server rechecks read access with the delegated one-ID probe. Trace denial revokes that generation across tabs. A detail-only denial preserves authorized summaries. No reveal, registration or export endpoints are enabled. Protected text is available only to eligible readers with a currently authorized investigation.

## T09 and T10 · Trace search and paging

**Synthetic verification only.** [G1 remains open](../specs/001-trace-explorer/phase-1/README.md). Keep `Studio:EnableTraceReads` at its default of `false` in deployments. The [service tests](#verification) enable the setting with an injected synthetic transport. No live credentials or customer traces are needed to exercise paging.

Use the authenticated, same-origin POST headers from T06 plus a positive `X-Request-Revision`. Start a [typed search](../specs/001-trace-explorer/phase-2/t09.md) at `/api/v1/searches`. Submit its search reference and one returned hit to `/api/v1/investigations`. Continue either read at `/api/v1/pages` using its opaque cursor and original revision. A summary can be complete while exception classification is still in progress. A partial result without a cursor requires an explicit restart.

The single service process keeps up to eight read chains per session and serves at most two concurrent trace requests per session. Each read expires after ten minutes or at session expiry, whichever comes first. Switching accounts, disconnecting or restarting the service invalidates previous reads. An upstream 401 requires fresh sign-in because Studio retains no refresh credential. See [T10 limits, retry and recovery](../specs/001-trace-explorer/phase-2/t10.md#resource-limits-and-recovery) and the [client contract](../specs/001-trace-explorer/contracts/README.md#pagination-and-cancellation).

## T11 · Trace Explorer

Open **Trace Explorer** in the connected workspace. Search by UTC creation time or by a typed identifier, then open any matching execution. The hosted client keeps the original matches separate from the broader investigation. [T11](../specs/001-trace-explorer/phase-2/t11.md) documents the controls, interruption behavior and synthetic browser scenarios. Run the same browser suite as T07 above. No live probe is required to run those tests.

## T13–T16 · Investigation and protected inspection

The same-origin worker consumes only the current investigation's summary rows. Hosted callers remain unresolved without verified clock precision. Complete synthetic examples can supply a 1 ms bound in the test harness. The worker never takes a calibration or parent claim from an API request or a trace.

Use **Waterfall**, **Operation tree** and **Executions** to inspect the same selection. Filtering is local and preserves the evidence. **Next match** returns to a search hit. **Next exception** starts with the deepest available exception from an unselected position and cycles through the recorded rows. **Focus** keeps the connected account in view. Press Escape within the investigation to exit focus.

For **Trace messages** or **Exception**, POST to `/api/v1/details` with the current generation, request revision and anti-forgery headers. The body identifies one `investigationRef`, `traceLogId` and `field`. See [T15](../specs/001-trace-explorer/phase-3/t15.md) for the field policy and [G3 review](../specs/001-trace-explorer/phase-3/README.md) for reproduction commands. G1 and G2 remain open. Do not enable trace reads for live users.

## Phase 5 · Optional investigation features

Use the [synthetic review packet](../specs/001-trace-explorer/phase-5/README.md) for test commands, switches, expected totals, rollback and outstanding gate decisions. All four switches default off and require trace reads. Only an active verified session can advertise them through `X-Studio-Features`.

- **Saved views** stores private criteria in protected server memory. Relative windows recalculate when opened. Names and criteria expire within 24 hours or on restart.
- **Copy link** identifies a retrieved execution. **Open link** checks the recipient’s environment and current permissions. Treat IDs as sensitive.
- **Bookmarks** keeps private notes in tab memory. Select two distinct groups to compare fresh reads under one verified connection.
- **Analytics** uses the submitted search. Choose **Open matches** to inspect related executions, then **Back to Analytics** to return to the same report.

Use only synthetic data until the [open gates](../specs/001-trace-explorer/phase-5/README.md#open-decisions) are resolved.
