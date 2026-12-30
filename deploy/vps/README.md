# Linux VPS · T05 operator runbook

Use one private pilot deployment per host. Caddy terminates HTTPS on TCP 443 and routes the approved hostname to the .NET service. No application port is published. The service trusts HTTPS assertions only from Caddy at `172.30.79.2`. Reserve the private bridge `172.30.79.0/28` or change the subnet, both static addresses and the trusted proxy value together. Keep other containers out of this network.

## Verify before deploying

On a separate Linux build worker with Docker, Compose 2.24.4+, Bash, OpenSSL, curl and Python 3, run these commands from the repository root.

```sh
docker build --pull -t studio:smoke .
bash deploy/vps/smoke.sh studio:smoke
```

The [CI job](../../.github/workflows/vps-smoke.yml) follows the same procedure. The smoke test parses the production Caddyfile, then switches to a temporary CA, a loopback port and an internal application network. It generates a disposable client certificate, injects synthetic settings and verifies the TLS chain, hostname, HSTS, health and anonymous session denial with spoofed headers. It cleans up only its own containers, volumes and temporary files. It does not contact Entra or Dataverse, prove sign-in, publish an image or deploy a VPS.

Promote the tested image through the approved private registry or signed offline transfer. Record the exact digest and previous working build. Rebuild regularly with patched .NET images, review the pinned Caddy digest and retest both.

## Prepare the host

1. Approve hosting region, provider access and incident ownership. Patch the OS and Docker. Limit administration to trusted networks with key-based SSH. Allow TCP 443 at the provider firewall. Restrict other inbound traffic. Use an approved DNS hostname pointing directly to this host. The supplied issuer requires public TLS-ALPN-01 challenge access on 443. For private VPN-only service, arrange a trusted internal issuer or approved DNS-based issuance first. Never deploy the smoke override.
2. Register the exact Web callback `https://<approved-host>/signin-oidc` for the single-tenant operator application. Use the registration's approved RSA certificate, at least 2048 bits, and upload only the public certificate to Entra. Allow outbound HTTPS to Entra, the certificate authority and each approved Dataverse host. Use delegated Dynamics CRM permissions for the later trace checks.
3. Copy [settings.env.example](settings.env.example) to `/etc/dvstudio/pilot.env` outside the repository. Replace every value. Use a reviewed image digest, a lowercase hostname without port or scheme and the exact two approved Dataverse HTTPS origins without trailing slashes. Protect the settings file with mode `0600`. Never place passwords, keys or tokens in environment variables.
4. On an encrypted host volume, prepare `/etc/dvstudio/runtime/catalog.json` using the [fixture](../../hosted/Studio.Catalog.Tests/catalog.fixture.json) only as a structural example. Replace every ID, name, origin and grant. Use the Dataverse OrganizationId for each target, the same tenant and client as the deployment, and Entra object IDs for operators. The two primary deployment origins are independent of the file. List the approved Entra object IDs per profile in `operatorIds`. The subset allowed to investigate must also appear in `investigatorIds`. A further subset may appear in `maskedReaderIds`. Omitting the latter two arrays denies those permissions. Migrate old catalogs with the [permission policy](../../specs/001-trace-explorer/phase-1/t08.md) before rollout.
5. Put the matching passwordless PFX with its private key at `/etc/dvstudio/runtime/certs/<credentialRef>.pfx`. The registration reference must match `STUDIO_CREDENTIAL_REF`. Mount only the catalog and required certificates. Use root ownership, group 1654, directory mode `0550` and file mode `0440`. These IDs refer to the container namespace. Map them appropriately for rootless Docker. Reject symlinks and any shared host account with access to this group. The runtime mount is read-only. Use a protected secret delivery channel and rotate before expiry.

## Launch and recover

From `deploy/vps` on the approved VPS, run the following with the private settings file. Ensure the image is already available if using offline transfer.

```sh
docker compose -p dvstudio-pilot --env-file /etc/dvstudio/pilot.env config --quiet
docker compose -p dvstudio-pilot --env-file /etc/dvstudio/pilot.env up -d --no-build
docker compose -p dvstudio-pilot --env-file /etc/dvstudio/pilot.env ps
```

Check `GET /healthz` for HTTP 200 over trusted HTTPS and anonymous `GET /api/v1/session` for HTTP 401 and `Cache-Control: no-store`. Verify the portal with approved and excluded users before allowing broader access. These checks cover the operator catalog only. Record sanitized failures. Complete delegated verification and the G1 identity matrix separately.

Keep Caddy certificate storage private and persistent across restarts. Monitor HTTPS availability, restarts, expiry and disk pressure. Keep URLs, tokens, cookies, trace bodies and runtime mounts out of logging and backups. Replace credentials and catalog atomically, then recreate the web container. An application restart invalidates sessions. Repeat the access checks after each change.

For a scope or disclosure incident, stop the proxy and application immediately, revoke affected sessions and credentials, and notify the designated incident owner. Restore the previous reviewed image digest and compatible configuration, recreate the containers and verify permitted and denied cases again. If no trusted build is available, keep the service stopped. Never substitute the v4 local connector.

## Incident response and rollback

The [T19 runbook](../../specs/001-trace-explorer/phase-4/t19.md) covers local alert delivery, escalation, shutdown, revocation, least-privilege evidence handling and recovery. Keep `STUDIO_ENABLE_TRACE_READS=false` while approvals are outstanding. Configuration changes take effect on application replacement. Ensure the non-root proxy can read the three public Caddy configuration files. Keep private settings and runtime material restricted as described above.

The smoke test accepts an optional second locally built image tag to verify rollback to a compatible prior build. Without it, the test replaces the containers with a fresh instance of the same image. Both modes leave trace reads disabled and send only synthetic signals to a temporary Unix socket.

For the [T26 two-image rehearsal](../../specs/001-trace-explorer/phase-6/t26.md), the verification workflow builds the candidate and a pinned historical fixture, replaces both containers and checks the fresh historical host with synthetic identities. Run `bash deploy/vps/smoke.sh studio:smoke studio:historical` from the repository root after those local images have been built. Both references must resolve to different image IDs. Do not point this fixture at a live Compose project. A successful historical test does not establish an approved production rollback target.
