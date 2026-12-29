# Dataverse Studio hosted service

The approved [Linux VPS architecture](../specs/001-trace-explorer/phase-1/hosting.md) runs the .NET 10 service behind Caddy. The [deployment guide](../deploy/vps/README.md) covers the container, HTTPS, isolated settings, certificate permissions, operating checks and rollback. The [v4 prototype](../v4/README.md) stays separate.

## T05 · Operator authentication and catalog

**ENV-01 · G1 · Platform** · [Plan](../docs/implementation-plan.md#4-phase-1-verified-connections-and-access) · [Draft contract](../specs/001-trace-explorer/contracts/README.md)

Use a single test directory and web registration for the initial pair of sandboxes. Supply a separate configuration for each deployment. No identity, certificate, secret or private catalog belongs in source control. The browser cannot choose an authority, origin, redirect destination or credential reference.

| Request | Behavior |
| --- | --- |
| `GET /healthz` | Check the HTTPS origin and operator certificate readiness. No environment details are disclosed. |
| `GET /auth/login` | Begin an Entra authorization code challenge with PKCE. Use a fixed callback and a five-minute sign-in window. |
| `/signin-oidc` | Validate signature, issuer, audience, state, nonce, tenant and subject. Issue an encrypted host-only operator cookie and return to the session endpoint. |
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

**Scope of this evidence.** These tests do not prove tenant consent or Dataverse permissions. The [A01 and A02 scenarios](../specs/001-trace-explorer/acceptance.feature) also require delegated identity, organization and trace privilege checks under T06. G1 requires the approved sandbox matrix and separate environment-owner and security review.
