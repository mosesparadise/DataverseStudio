# T05 · Environment catalog contract

**In progress** · ENV-01 · A01 and A02 · G1 · Platform

This is an isolated .NET 10 implementation of the catalog rules. It uses synthetic identities and a certificate inventory function. It does not host an endpoint, read keys or contact a tenant. The [v4 application](../v4/README.md) is unchanged. See the [G0 decision record](../specs/001-trace-explorer/phase-0/README.md) and [T05 entry requirements](../docs/implementation-plan.md#4-phase-1-verified-connections-and-access).

## Reproduce the contract checks

From the repository root with the .NET 10 SDK installed, run the following commands. The first needs NuGet connectivity. The tests use no network or secrets.

```sh
dotnet restore hosted/Studio.slnx --locked-mode
dotnet test hosted/Studio.slnx -c Release --no-restore
```

## Configuration and trust boundaries

1. Use a separate configuration per deployment. The [synthetic example](Studio.Catalog.Tests/catalog.fixture.json) belongs to tests. Keep real settings, operator IDs and private keys outside the checkout and container image. One application tenant is associated with each configured profile.
2. Supply an independent server-maintained list of exact HTTPS origins. A valid commercial hostname still needs explicit approval. Canonical lowercase origins have no trailing slash, credentials, port, query, fragment or path. Nothing in the browser may change this list. No redirects are consumed by the catalog.
3. Load the whole snapshot atomically with `ProfileCatalog.Load`. Reject unknown fields, duplicate properties, ambiguous organization mappings and missing credentials. The inventory must check availability of a usable certificate **for the specified directory, application and reference**. It must never return key material. Real certificate acquisition and rotation are pending hosting integration.
4. Pass only the single, validated Entra identity supplied by the host's authorized authentication scheme, with OIDC claim mapping disabled. The library consumes `tid` and `oid`. It does not validate tokens or accept caller-supplied claims. The same object ID from another directory grants no access. An empty grant list denies everyone.
5. Use `VisibleTo` after authentication. Serialize only the `Profile` projection with web JSON naming. It matches the disconnected profile in the [draft session example](../specs/001-trace-explorer/contracts/examples/success.json). The schema omits the organization URL requested by ENV-01. Agree how to show the approved address before the picker ships. Never add a client-controlled origin.
6. Recheck access with `Resolve` for the exact alias on selection. Do not use a previous list result as a capability. Treat missing and forbidden aliases identically. Recheck the live authorization policy and session before releasing any later response.

## Review scenarios

| Given | When | Expected |
| --- | --- | --- |
| The first synthetic operator in the configured tenant | List profiles | Sales UAT and Service QA. No credential or organization metadata. |
| The second operator | List then attempt Service QA directly | Only Sales UAT appears. The other selection is denied. |
| Unknown, unauthenticated, wrong tenant or ambiguous principal | List or select | No authorized target. The future HTTP host must reject unauthenticated requests before calling the catalog. |
| Duplicate key, missing credential, extra setting or unapproved origin | Load deployment configuration | Reject the deployment without including input values in the error. |
| A different profile's key provider fails | Resolve the requested valid target | Unrelated credentials are not consulted. Provider failures for the selected target fail closed. |

## Remaining gate work

Review the [hosting option](../specs/001-trace-explorer/phase-1/hosting.md) and obtain G0 decisions and the approved provisioning reference. T05 still requires the HTTPS host, authenticated session route, real credential integration and deployment validation. T06 covers delegated verification of the actual organization and trace privilege. Passing these tests cannot establish the real A01 and A02 outcomes. No release or operational approval is recorded.

To withdraw this isolated change, revert the catalog commit. There is no live route, deployment or stored state to roll back.
