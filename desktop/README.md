# Dataverse Studio · Desktop proof of concept

[Start here](START-HERE.md) for launch instructions, a sample investigation with expected results and Microsoft Entra setup. The desktop evaluation uses the enhanced Trace Explorer from the hosted application. It leaves the approved hosted architecture and G1–G6 decisions unchanged.

[Windows build workflow](ci/README.md) covers automated checks, package downloads, checksums and the optional publisher ID for all three editions.

## Windows pilot and ongoing support

Product and Engineering approved [ADR-07](../specs/002-desktop/phase-7/decision.md) for **Windows 11 25H2 x64** and newer qualified versions. **WPF with WebView2** is primary. **Avalonia and Electron** are fallbacks. All three share the same Studio client, correlation algorithm and engine. Keep maintaining, building and testing all three until the project owner explicitly approves a change.

Choose an app explicitly and start a fresh session. WPF and Avalonia require Evergreen WebView2 on Windows. Electron bundles its browser. A failed sign-in or denied environment never triggers an automatic switch. Live verification and final default selection remain open at G8.

| Decision | WPF | Avalonia | Electron |
| --- | --- | --- | --- |
| Target | Windows x64 | Windows x64 and Linux x64 | Windows x64, Linux x64, macOS arm64 and x64 |
| Browser | Evergreen WebView2 | Evergreen WebView2 on Windows, WebKitGTK 4.1 on Linux | Bundled Chromium |
| Isolation | InPrivate profile, host objects disabled | InPrivate WebView2 or ephemeral, sandboxed WebKitGTK with a native request filter | Sandboxed renderer, in-memory session, context isolation, no Node access in the page |
| Verification | Synthetic Windows walkthrough and keyboard zoom | Synthetic Windows walkthrough and keyboard zoom, Linux evaluation under X11 | Synthetic Windows walkthrough at two device scales, Linux evaluation, macOS engine published for both architectures |
| Release work | Test on Windows and sign | Test WebView2 on Windows, validate more Linux distributions, sign and package | Test each target, sign Windows, sign and notarize macOS, plan Chromium updates |

For a fair comparison, use the same Windows machine, user, display scale and sample. Record time to a usable window on three cold launches, combined memory for the shell, renderer and engine, reader scrolling, keyboard focus, and whether the child process exits on close. Repeat the Microsoft flow only after the sandbox owner authorizes testing. See the [measured Windows runner results](../specs/002-desktop/phase-7/comparison.md) and [pending client checks](../specs/002-desktop/phase-7/test-matrix.md).

### Avalonia implementation

The Avalonia 11 window owns startup, the status and zoom bar, error recovery and shutdown. A native child window hosts the existing React and Fluent UI workspace. Only the desktop shell and its controls use Avalonia XAML. The WebView2 host uses the Core API directly without WPF. The Linux host embeds a GTK 3 plug in the Avalonia X11 window and shares the GLib event loop.

The Windows request interceptor and the Linux web process extension apply the per-launch header outside JavaScript. On Linux, only the dedicated extension directory is added as a read-only path to the WebKit sandbox. The filter rejects other authorities and redirects. The engine requires the private header, including on worker files. Desktop POSTs use same-origin mode and referrer policy so WebKit preserves the exact Origin on those calls. The hosted client keeps its existing request policy. Neither shell exposes an authentication bridge to the page.

Keep the entire application directory, especially the native libraries, web extension and publisher file, protected against modification. The desktop package trusts code installed there. On Linux a current WebKitGTK 4.1 runtime, GTK 3, X11 or XWayland and working WebKit sandbox support are required. macOS and native Wayland support for this shell remain outside the evaluation.

## Sign in and choose a sandbox

The publisher [configures one multitenant public client](PUBLISHER-SETUP.md) for all three editions. The engine reads `Studio.Desktop.clientid` once at startup. The private `GET /desktop/options` response exposes the `accountSignIn` and `urlSignIn` flags. A missing or malformed file leaves advanced sign-in, connection strings with explicit IDs and offline samples available.

1. **Sign in with Microsoft** sends only `{"mode":"signIn","approved":true}` to `POST /desktop/start`. MSAL opens the system browser for a work or school account using the Microsoft `organizations` authority.
2. The native engine takes the concrete tenant from the validated sign-in result. It queries Dataverse Global Discovery and keeps only enabled commercial sandboxes matching that tenant. If none qualify, `no_sandboxes` prompts the user to check their account or target a guest directory by URL.
3. The picker searches names and hosts locally. Selecting **Connect** sends the chosen profile key. The engine checks membership, requests a delegated token for the selected sandbox and verifies `WhoAmI` and trace-read access. No trace request runs before selection. A denied trace check on a sandbox selection returns the same account to a disconnected picker with a fresh session generation and the previous deadline. Changing accounts or losing active trace access discards the previous connection.
4. **Cancel** stops a pending sign-in. **Sign out** from the picker or **Disconnect** from an active connection lets the user start discovery under another account. Each session covers one directory.

### Target a directory by URL

**Use an environment URL** supports guest access and single-tenant registrations. On approval the renderer posts `mode=url`, `origin` and `approved=true`. Only a reviewed connection string can add the optional organization pin in the UI. The engine rejects supplied tenant and client IDs in this mode. It probes the validated root's `/api/data/v9.2/WhoAmI` endpoint without cookies, credentials or redirects. A single HTTP 401 Bearer challenge must provide a matching `resource_id` and an `authorization_uri` with a nonzero tenant GUID on a supported Microsoft identity host. Ambiguous challenges and generic authorities require advanced sign-in.

The header supplies a tenant hint only. Studio constructs the MSAL authority itself, targeting the sandbox's directory even for guest users. The signed-in tenant must match, and Global Discovery must return exactly one matching enabled sandbox before Studio requests its delegated token. The authenticated organization and permission checks still apply. No tenant or application settings from a pasted string override a publisher session.

## Desktop connection strings

The [walkthrough](START-HERE.md#quick-connection-with-a-string-or-url) covers both a bare URL and a reusable OAuth string. Omit both IDs to use the packaged Studio registration. Explicit IDs select a custom registration with the registered `http://localhost` desktop redirect.

| Field | Interpretation |
| --- | --- |
| `Url` | Required commercial Dataverse HTTPS root. Accepts `Server`, `ServiceUri` or `ServiceUrl`. A bare root URL also works. |
| `TenantId`, `ClientId` | Required together for custom registrations. The review form asks for missing values. Aliases include `DirectoryId`, `AppId` and `ApplicationId`. |
| `OrganizationId` | Optional additional constraint, also `OrgId`. Without it the engine resolves exactly one enabled sandbox by URL. |
| `AuthType` | Optional. Only `OAuth` is supported. `AuthenticationType` is also recognized. |
| `RedirectUri`, `LoginPrompt` | Optional compatibility settings. `RedirectUri` or `ReplyUrl` must be `http://localhost`. `Auto`, `Always` and `SelectAccount` keep interactive Microsoft account selection. |
| `SkipDiscovery`, `RequireNewInstance` | Optional. Studio always checks discovery and creates a new identity session. Only `false` and `true` respectively are compatible. |

Use semicolon-separated fields, up to 4,096 characters. Names are case insensitive. The parser rejects duplicate aliases, unsupported keys, zero or malformed GUIDs, credential fields, URL paths, user info, explicit ports, query strings and fragments. **Copy connection string** rebuilds only the validated OAuth settings. The app does not persist the input. The device clipboard may retain what you explicitly copy.

The desktop client parses the string locally. On approval with custom IDs it posts only `mode=connectionString`, `approved`, `origin`, `tenantId`, `clientId` and the optional `organizationId` to the private engine. The engine validates the destination independently, rejects unknown JSON properties, checks for ambiguous discovery matches and pins the selected organization. Switching accounts repeats discovery. The existing manual mode still requires an explicit organization ID.

## How a read works

1. The host starts its bundled self-contained .NET 10 `Studio.Engine` process. That process listens on an ephemeral IPv4 loopback port. A private pipe carries the chosen origin and a fresh random value. The host adds that value only to requests for the exact origin. The engine checks the host, request origin, session generation and anti-forgery token as applicable. It stops when its input pipe closes.
2. The engine serves the existing React and Fluent UI client built in desktop mode. Search, correlation, investigation, analytics, bookmarks, saved views and the enhanced diagnostic reader use the existing client and analysis worker. The normal web build retains its hosted sign-in.
3. Sample mode reads the repository's fictional Contoso and Wingtip fixtures with relative timestamps. It needs no identity provider. Live mode uses MSAL.NET as a public client with authorization code and PKCE in the default browser. Entra handles MFA and Conditional Access. The native process keeps the token cache in memory. The page receives account and environment labels, never a Microsoft access token.
4. The engine requests commercial Global Discovery, keeps enabled sandboxes in the selected tenant, and checks a manual URL and organization ID against the same list. It acquires a delegated grant for the selected organization, checks `WhoAmI` against the expected organization, then probes trace-read access. The Dynamics CRM delegated permission acts as the user. Its scope is broader than read-only. Studio restricts its Dataverse requests to the supported reads.
5. The existing Dataverse verifier, query planner, transport, projections, paging ledger, masked diagnostic policy and view store compile into the desktop engine from shared source. No Studio cloud server is involved. An investigation expands the selected organization and correlation ID across messages, request IDs and depths. Depth alone cannot establish a parent. Existing uncertainty and incomplete-result indicators remain in force.
6. Changing environments or accounts cancels the prior investigation and rotates its generation. The server scopes saved views to the user and organization in process memory. **Copy link** produces an identifier beginning with `#trace/` for **Open link**. Recipients still need the correct environment and permissions. Treat the identifier as sensitive.

## Recent and favourite environments

In **Environments**, use the star to mark a favourite. Filter by **Favourites** or **Recent** and search by name or host. Recent shows the last five successful connections. Removing an entry from Recent leaves its favourite setting untouched. Choosing an environment always checks it again.

**Switch directory** signs you out of Studio and opens a fresh URL or tenant sign-in. The engine keeps preferences in memory separately for each account, app registration and directory while it is running. Choose **Forget account** and confirm to erase this account’s preferences and sign out. Closing Studio clears all preferences. A Microsoft browser session may still be signed in.

## Scope and verification

- No separate Studio database, hosted certificate, app secret or Dataverse solution install is required. Studio uses the publisher registration for account and URL sign-in. Live access requires tenant consent, Dataverse privileges and an [administrator-managed Windows trace policy](../specs/002-desktop/phase-8/access-policy.md). Without verified policy the desktop engine denies live investigations. Offline sample mode works without it.
- A session lasts at most one hour and ends earlier if the access token expires. Sign in again when prompted. Disconnect drops the active Studio session. The system browser may retain its own Microsoft sign-in.
- The current connection paths require supported commercial `https://<organization>.crm[region].dynamics.com` origins, a matching discovery record and explicit confirmation. Unsupported or ambiguous results fail closed. Discovery can reject paginated or unusually large responses. Sovereign clouds and unattended authentication are outside this evaluation.
- Summary-only readers cannot request diagnostic bodies. Authorized live fields use the existing masking policy. Only the fictional examples show full synthetic diagnostics. Unmasked live text, registration writes, changes to logging and diagnostic export are disabled.
- The packages are unsigned evaluation builds. Windows UI, macOS packaging, real Microsoft sign-in and real Dataverse responses need native and live validation. Use approved test machines. Keep hosted trace-read settings and live verification gates unchanged.

### Evidence from this build

| Check | Result |
| --- | --- |
| Native tests | 40 identity, 47 engine and 19 Windows process and origin policy tests passed. Identity and Dataverse responses were simulated |
| Avalonia | Both x64 packages built. Linux X11 exercised the application with WebKitGTK 2.52.6 and synthetic traces. Native extension checks cover 22 request and launch-input cases |
| Electron tests | 3 policy tests and the Linux navigation, worker and shutdown smoke check passed |
| Real desktop flow | Linux Electron exercised configured and unconfigured packages, simulated Microsoft sign-in without fields, empty and cancelled discovery, picker search, access denial and recovery, sign-out, URL entry and connection strings. The offline flow inspected a Sales UAT failure, navigated the diagnostic reader, switched to Service QA and disconnected |
| Engine process | Local authorization, cache headers, paging, stale state and disconnect passed |
| Client | 116 unit tests passed, including the desktop parser and WebKit request settings. The hosted bundle built successfully |

### Live checks still pending

Use two approved sandboxes, two authorized testers and a tester without trace-read privileges. Verify discovery, browser return after MFA, organization identity, known correlation counts, masked diagnostics, permission denial and switching account and environment during a pending read. Verify that the previous details and copied identifiers cannot be opened in the other sandbox. Compare each result with the source rows in Dataverse. Record only sanitized evidence. Repeat on Windows for all three shells before choosing a default.

## Build from a clean checkout

Use Node.js 24, npm and the .NET 10 SDK. Run from the repository root. Restore requires access to npm, NuGet and the matching Electron distribution for Electron builds. Use an unused output directory for each command. Builds share the client output, so run them sequentially. The examples use sibling output directories.

```sh
npm ci --ignore-scripts --prefix hosted/client
node desktop/build.mjs wpf win-x64 ../studio-wpf-win
node desktop/build.mjs avalonia win-x64 ../studio-avalonia-win

npm ci --prefix desktop/electron
node desktop/build.mjs electron win-x64 ../studio-electron-win
node desktop/build.mjs electron linux-x64 ../studio-electron-linux
```

For Linux Avalonia, compile the WebKitGTK host and web process extension on x64 Linux. The example uses Debian 13. The build helper invokes the native build script during packaging.

```sh
sudo apt install build-essential pkg-config libgtk-3-dev libwebkit2gtk-4.1-dev
node desktop/build.mjs avalonia linux-x64 ../studio-avalonia-linux
```

For macOS, use a Mac with Xcode command line tools. Install both npm projects as above, then select the required target.

```sh
node desktop/build.mjs electron osx-arm64 ../studio-electron-arm
node desktop/build.mjs electron osx-x64 ../studio-electron-intel
```

Add the path to the publisher file to enable Microsoft sign-in and the URL option. An invalid file stops the build. Omitting it keeps the advanced and sample paths.

```sh
node desktop/build.mjs wpf win-x64 ../configured-wpf ../Studio.Desktop.clientid
node desktop/build.mjs avalonia win-x64 ../configured-avalonia ../Studio.Desktop.clientid
node desktop/build.mjs electron win-x64 ../configured-electron ../Studio.Desktop.clientid
```

Each build creates an engine staging directory and a complete `DataverseStudio-*` application directory. Keep the complete application together. Include the Studio license, dependency notices, START-HERE.md and PUBLISHER-SETUP.md when distributing evaluation builds. The script does not sign, notarize or install the app.

## Reproduce the checks

```sh
dotnet test desktop/Studio.Identity.Tests -c Release
dotnet test desktop/Studio.Engine.Tests -c Release
dotnet test desktop/Studio.Windows/tests -c Release
npm --prefix desktop/electron test
npm --prefix hosted/client test
```

For Avalonia on Linux, test the native filter and engine, then launch the packaged app. Follow the [sample investigation](START-HERE.md#compare-editions-in-five-minutes) and verify that resizing, keyboard input and Ctrl +/−/0 work inside the diagnostic reader. Close the window and confirm its engine exits. On Windows, repeat using `Studio.Avalonia.exe` and check tab navigation, focus, display scaling and removal of the temporary WebView2 profile.

```sh
testdir=$(mktemp -d)
cc -std=c11 -Wall -Wextra -Werror -o "$testdir/filter-test" desktop/Studio.Avalonia/tests/StudioExtensionTests.c $(pkg-config --cflags --libs webkit2gtk-web-extension-4.1)
"$testdir/filter-test"
app=../studio-avalonia-linux/DataverseStudio-Avalonia-linux-x64
node desktop/engine-check.mjs "$app/engine"
"$app/Studio.Avalonia"
```

With a Linux desktop and the Linux Electron build above, run the isolated shell fixture and the real desktop flow. The last command launches the development Electron shell against a local copy of the self-contained engine. Start with no existing `desktop/electron/engine` directory.

```sh
npm --prefix desktop/electron run smoke
node desktop/engine-check.mjs ../studio-electron-linux/engine
cp -R ../studio-electron-linux/engine desktop/electron/engine
node hosted/client/desktop-check.mjs
```

The real desktop check exercises the sign-in form without submitting credentials. Set `STUDIO_SHOTS` to an existing directory to capture the sample and connection screens. See the [web verification guide](../hosted/README.md) for the independent hosted checks.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Shell cannot load the workspace | Extract the entire archive to a writable user folder, verify the engine files and check WebView2 for WPF or Windows Avalonia. On Linux check the WebKitGTK prerequisites for Avalonia or Chromium sandbox support for Electron. |
| Microsoft sign-in unavailable | See [publisher setup](PUBLISHER-SETUP.md). Restart after installing the public ID file. |
| Microsoft cannot return to Studio | Have the publisher verify the registration, consent policy and desktop `http://localhost` redirect. Leave Studio open during browser sign-in. |
| No eligible sandboxes | Verify the selected account, directory, sandbox type, delegated consent and discovery access. For guest access, use the sandbox URL to target the other directory. |
| Trace access denied or no results | Check Plug-in Trace Log read permission, trace capture, the UTC interval and record retention. Use a recent known correlation. |
| Session expires or account changes | Reconnect to the correct sandbox. Previous investigation references expire deliberately. |

[Microsoft public-client redirect guidance](https://learn.microsoft.com/entra/msal/dotnet/acquiring-tokens/using-web-browsers) · [Dataverse OAuth](https://learn.microsoft.com/power-apps/developer/data-platform/authenticate-oauth) · [Global Discovery](https://learn.microsoft.com/power-apps/developer/data-platform/discovery-service) · [Tracing and logging](https://learn.microsoft.com/power-apps/developer/data-platform/logging-tracing)
