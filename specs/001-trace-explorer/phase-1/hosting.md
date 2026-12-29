# Dataverse Studio on a Linux VPS

**ADR-01 · Approved by Product and Engineering on 2026-12-29** · [G0 decision](../phase-0/README.md#decision-log)

Host the pilot on an external Linux VPS using Docker Compose. Before deployment, confirm the provider can process diagnostic data under the organization’s policy and name owners for patching, certificate rotation and recovery. Microsoft Entra still authenticates users, and Dataverse still enforces delegated permissions. No server has been purchased or deployed.

## Pilot design

Start with **2 vCPUs, 4 GB RAM and 40 GB encrypted SSD** as a sizing estimate for a small team. Build images in CI. Measure memory, latency and throttling under expected concurrency before resizing. Compare total costs including backups, monitoring, networking and administrator time.

| Component | Responsibility |
| --- | --- |
| Caddy | Terminate HTTPS, renew the site certificate and proxy only the approved host. |
| One non-root Docker container | Serve the React UI and ASP.NET Core .NET 10 API together under one HTTPS origin. Keep the application port private. |
| Microsoft Entra and Dataverse | Authenticate each investigator and authorize read-only requests against approved organizations. |

## Setup checklist

1. **Choose the boundary.** Approve provider, region, data processing terms, backup access and incident owner. Select a supported Linux distribution and dedicated test hostname. Isolate production on separate infrastructure with independent registrations, keys and settings.
2. **Restrict access.** Prefer a VPN for pilot users. Restrict administration to trusted networks, use SSH keys and require MFA on the provider account. Expose only necessary HTTPS and certificate validation traffic. Trust forwarded headers only from Caddy. Confirm outbound HTTPS to Entra and the two approved sandbox hosts.
3. **Configure sign-in.** Register the exact deployed HTTPS callback as a Web redirect. Use Microsoft.Identity.Web, authorization code flow with PKCE and delegated Dynamics CRM `user_impersonation` consent. Authenticate before listing authorized profiles. Verify tenant, user, `WhoAmI.OrganizationId` and trace read access before activation.
4. **Protect credentials.** Use a separate Entra client certificate. Upload its public certificate to Entra. Supply the private key through an approved secret manager or a restricted, encrypted host volume mounted read-only for the service. Keep it out of images, Git and logs. Test rotation before expiry.
5. **Limit retention.** Keep tokens and cursors in protected, short-lived server memory. Apply server-side masking and `no-store`. Exclude traces, URLs, query values, cookies and tokens from application and proxy logs, backups and crash reports. Never expose the unmasked v4 local connector.
6. **Verify and rehearse.** Patch the OS, proxy, runtime and container regularly. Alert on downtime, certificate expiry, disk pressure and error rates. Test both sandboxes, permitted and denied users, account switching and revocation. Obtain environment owner and security approval at G1.

## Recovery and growth

A single VPS is a single point of failure. Restarts require fresh sign-in. Test restoring approved configuration and the previous compatible image, invalidating sessions and cursors, and repeating allowed and denied checks. Disable access if recovery fails.

For high availability, plan two independent hosts, a load balancer, shared protected session state and a shared ASP.NET Core Data Protection key ring. If the team cannot maintain these controls, review ADR-01 before changing the hosting model.
