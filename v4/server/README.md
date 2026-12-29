# Connect Dataverse Studio v4

This optional Node.js adapter serves `Dataverse-Studio-v4.html` and reads plug-in trace logs as the signed-in user. It is intended for one operator on a trusted local machine. Start with a sandbox. A live connection needs Microsoft Entra and Dataverse configuration. The synthetic demo works without either.

## Start locally

Install Node.js 22 or later. From the folder containing `Dataverse-Studio-v4.html`, run the following commands.

```sh
cd server
npm ci
npm test
npm start
```

Open **http://localhost:4317/** in a current Chromium browser. Use this exact hostname. The server listens only on IPv4 loopback. With no local configuration, the environment list is empty and Studio offers its sample data. Opening the HTML file directly always bypasses the adapter. If you are editing the UI source, rebuild the HTML with `node build.mjs` from that folder and restart the adapter.

### Optional browser test

Stop the local server first. From this folder, install the optional browser tools and run the test.

```sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
npm run smoke
```

To use an existing Chromium executable, skip the browser download and set `CHROMIUM_PATH` to its full path. This check serves the current HTML and simulates Entra and Dataverse in memory. It ignores local credentials and environment settings. It exercises connection forms, a request ID search, correlation expansion, detail tabs, a deep link, switching, access loss, reconnection, sign-out and browser Back. It runs separately from `npm test`.

## Set up a live connection

1. In the [Microsoft Entra admin center](https://entra.microsoft.com/), create a single-tenant app registration for each approved directory. Add the **Web** platform with the exact redirect URI `http://localhost:4317/auth/callback`. Configure **Dynamics CRM → Delegated permissions → user_impersonation**. Grant consent according to tenant policy. Use an app approved for this local setup and a short-lived client secret. Record the secret **value** in your secret manager. Keep it out of the HTML, JSON, shell history, source control and screenshots.
2. Confirm the signed-in person has access to the intended Dataverse environment and **Read** on **Plug-in Trace Log**. Reading the organization's trace setting is optional. Studio does not modify trace settings. If necessary, an administrator can arrange a short, controlled test with tracing enabled and restore the prior setting afterward.
3. In this folder, copy `environments.example.json` to `environments.local.json`. Replace **all** sample values with the directory (tenant) ID, application (client) ID, friendly profile data, exact commercial organization URL and **Dataverse OrganizationId**. Obtain OrganizationId from the organization's developer resources or the authorized Web API `GET /api/data/v9.2/WhoAmI` result. The Power Platform environment ID can differ. Valid profile types are `Development`, `Sandbox` and `Production`. Choose a unique lower-case key beginning with a letter. Use the multiple-directory example below to add profiles across tenants.
4. Stop the previous server. Provide `STUDIO_CLIENT_SECRET` through your secret manager or one of the hidden prompts below. Run these commands in the `server` folder.
5. Reload the local URL, select the configured environment and sign in. Check the displayed user and environment before opening a trace. A successful connection validates the Entra tenant, checks the Dataverse organization and tests a one-row query. An empty successful query is valid. Sign out of Studio when done. The browser may retain its separate Microsoft sign-in session.

#### PowerShell 7.1 or later

```powershell
$previous = $env:STUDIO_CLIENT_SECRET
try {
    $env:STUDIO_CLIENT_SECRET = Read-Host "Entra client secret" -MaskInput
    npm start
} finally {
    $env:STUDIO_CLIENT_SECRET = $previous
}
```

#### Bash

```bash
(
  read -r -s -p "Entra client secret " STUDIO_CLIENT_SECRET
  printf '\n'
  export STUDIO_CLIENT_SECRET
  npm start
)
```

## Use multiple organizations and accounts

Existing single-tenant configuration files work unchanged. For several directories, copy [the multi-tenant template](environments.multi-tenant.example.json) to `environments.local.json` and replace the examples. The first two profiles use the default directory, registration and credential. The third profile selects another tenant, registration and environment variable.

| Field | How Studio resolves it |
| --- | --- |
| `tenantId` | The profile's Entra directory GUID takes precedence over the top-level value. Studio uses this tenant's authority and checks the returned token tenant. |
| `tenantName` | Optional label for the connection picker. The default label applies only to the default tenant. |
| `clientId` | The profile's app registration GUID takes precedence over the top-level value. Register the same localhost Web callback in every app. |
| `secretEnv` | The profile's environment variable **name** takes precedence over the top-level name. The default is `STUDIO_CLIENT_SECRET`. Use a different name for each distinct credential. |
| `organizationId` | The Dataverse organization GUID for that profile. Studio verifies it with `WhoAmI` before permitting reads. |
| `key` | Unique across the installation. Use 1–40 lower-case letters, digits and hyphens, starting with a letter. Keep it stable for saved links. |

Supply each configured environment variable to the Node process before startup. For the multi-tenant example, also set `STUDIO_FABRIKAM_CLIENT_SECRET` in the same process before running `npm start`. Restore that variable afterward if using PowerShell. Restart after changing a registration, rotating a credential or editing profiles. Studio refuses to start if a referenced variable is empty or missing.

Use the account menu to select a different profile or sign in to the current profile again. The Microsoft account picker appears on every connection. Confirm the selected organization and the signed-in identity. Switching invalidates the previous session, clears its token cache from use and cancels pending reads. A failed login leaves Studio disconnected. Use separate browser profiles to keep two simultaneous sessions independent. Tabs in a single browser profile share the Studio session cookie.

## Verify against a sandbox

- Generate a known test operation. Compare a trace ID, correlation ID and execution duration to an authorized source. Search its correlation directly to load related retained rows outside the initial time window.
- Confirm trace text only loads on demand. The summary never includes message or exception bodies. A separate exception-ID query can yield an unknown status if unavailable.
- Try a second browser profile without trace access and confirm it cannot read logs. Sign out or switch environments and verify that the previous data clears. Test a deliberate organization mismatch in a disposable profile and confirm the connection fails.
- If sign-in fails, verify the Web redirect URI, consent, tenant, secret expiry, commercial origin and organization GUID. Check that the browser accepts Secure localhost cookies. A missing capture setting means the optional setting query could not be used. An empty list can also reflect retention, the time window or capture mode.

## Boundaries

- This adapter supports public Azure commercial organization origins such as `https://org.crm.dynamics.com` and `https://org.crm4.dynamics.com`. The administrator's allowlist is read at launch. The browser cannot supply a token audience, upstream link or arbitrary OData expression. The service sends GET requests only to Dataverse.
- Each browser session gets an isolated in-memory MSAL cache. Authorization uses a confidential client, PKCE, nonce and state. Sign-in forms require a same-origin request and a session CSRF token. The session expires after one hour and sign-in challenges after five minutes. Restarting discards all sessions. The HTTP localhost exception and Secure cookie behavior are for local development. Do not proxy, expose or share this listener.
- The adapter sends **unmasked** `messageblock` and `exceptiondetails` to signed-in readers selecting a row. These fields can contain sensitive information. Use approved environments and trusted accounts only. Configuration, secure configuration and profiler data are never selected. The adapter writes no trace payloads to disk and sends no-store headers. It does not implement the production masking, role and audit controls in the design.
- Queries accept a half-open UTC creation interval of up to 24 hours or a single correlation, request or trace GUID. Results are bounded by 2,000 rows or 24 pages per projection, two simultaneous reads per session and a 45-second Dataverse read budget. A partial result carries a warning. Continuations must match the allowlisted origin and trace table path. Repeated failures or long rate limits are surfaced to the user.
- `npm test` uses simulated Microsoft sign-in and Dataverse responses. Live sign-in, tenant consent, read privileges and visibility of the sample operation must be verified in an authorized environment. The tests use no live credentials.

Before deploying beyond a private development machine, implement HTTPS, centralized credential management, fine-grained access control, redaction, audit logging and operational monitoring.
