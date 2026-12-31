# Dataverse Studio · Desktop evaluation

Try both editions against the same offline case. The applications include the .NET runtime. You do not need a VPS, a hosted Studio instance, a Dataverse solution installation or a Microsoft account for the sample.

## Open the app

Verify the SHA-256 digest against the supplied list and extract the **entire** archive into a user-owned folder. These are unsigned proof-of-concept builds. Use an approved test machine and follow its application control policy. If a build is blocked, have IT review it or build from source.

| Edition | Start here | Prerequisite |
| --- | --- | --- |
| Windows x64 · WPF | Open `DataverseStudio-Windows/Studio.Windows.exe` | Current [Microsoft Edge WebView2 Evergreen Runtime](https://developer.microsoft.com/microsoft-edge/webview2/#download) |
| Windows x64 · Electron | Open `DataverseStudio-win32-x64/DataverseStudio.exe` | Chromium is included |
| Linux x64 · Electron | Extract the tarball and run `./DataverseStudio-linux-x64/DataverseStudio` | Graphical desktop with Chromium dependencies and sandbox support. Run as an ordinary user. |

Keep the engine and resources beside the app. The shell starts and stops its own private local engine. Opening the engine executable by itself will not open Studio.

## Compare the two editions in five minutes

1. Choose **Explore sample data**, then **Connect to Sales UAT**. The active connection should show Sales UAT.
2. Open **Trace Explorer** and choose **Run sample trace**. Select **Warehouse.ValidateAllocation**.
3. Check the four executions across three request IDs. The correlation spans **225 ms**. Compare the waterfall, tree and list, then return to the failing execution. Overlapping durations can add up to more than the elapsed span.
4. Open **Trace messages** and look for `Requested units = 8`. Select **Expand**, then **Exception**. Check for `0x80040265`, search for `CheckQuantity`, and try **Next frame**. Press **Esc** to return.
5. In **Environments**, choose **Connect to Service QA**. Run the sample again and select **Wingtip.IssueTicket**. Expect only two executions, even though this sample reuses the correlation ID. Sales UAT details must disappear.
6. Choose **Disconnect**. Expect the original connection screen. Close the app and repeat in the other edition.

## Connect an approved sandbox

Live Microsoft sign-in and Dataverse access still need verification. The sample is the tested starting point.

1. Paste your sandbox **Environment URL** on the Studio home screen, for example `https://contoso.crm4.dynamics.com`. Use the HTTPS root without a page path, query or fragment.
2. Confirm that you have permission to read plug-in traces. Select **Sign in with Microsoft**. Sign in with your work or school account in the browser and complete any MFA or consent prompts. If your organization requires approval, contact its administrator.
3. Studio determines the directory, matches the sandbox to your account, checks its organization ID and verifies trace-read access. You need no app registration of your own and no IDs in a configured copy.
4. Open **Trace Explorer** and look for a known correlation ID. Your account needs Read access to Plug-in Trace Log and a recent traced execution. Studio never changes tracing settings. Disconnect before switching tenants.

If your copy shows a publisher setup message, obtain a configured package from the publisher. **Publishers** can follow [one-time setup](PUBLISHER-SETUP.md) for both editions. The offline sample and advanced options remain available in unconfigured copies.

### Quick connection with a string or URL

Select **Use a connection string** and paste a URL or this form with your actual sandbox.

```text
AuthType=OAuth;Url=https://contoso.crm4.dynamics.com;
```

Choose **Review connection**. In a configured copy, Studio handles both IDs. If you paste an explicit tenant or client ID, Studio keeps the custom registration and asks for the other ID. Unconfigured packages also require both IDs here.

```text
AuthType=OAuth;Url=https://contoso.crm4.dynamics.com;TenantId=<tenant-guid>;ClientId=<client-guid>;
```

Optionally supply an `OrganizationId` to require that exact discovered organization. Choose **Copy connection string** for later reuse. Studio does not save the string. Confirm access and select **Sign in and connect**.

Use delegated OAuth only. Leave out usernames, passwords, tokens, certificates and client secrets. Studio checks the format locally. The system browser may retain its own Microsoft session after disconnect.

### Other ways to connect

Choose **Advanced sign-in** for an approved custom desktop registration. Enter the directory and application IDs. **Discover my sandboxes** lists accessible environments. **Enter a sandbox URL** asks for a root URL and organization GUID. The Power Platform environment ID is a different identifier. All live paths require Microsoft discovery, the desktop `http://localhost` redirect and Dynamics CRM delegated `user_impersonation`.

This evaluation supports commercial-cloud sandboxes. Live diagnostic text stays masked. Production environments, live unmasking and diagnostic export are outside its scope.
