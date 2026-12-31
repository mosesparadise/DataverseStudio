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

1. In Microsoft Entra, register a single-tenant application for your organization. In **Authentication**, add **Mobile and desktop applications** and register `http://localhost`. Under **API permissions**, add **Dynamics CRM** → **Delegated permissions** → `user_impersonation`. Follow your organization's consent and assignment policy. No secret or certificate is needed.
2. Use an authorized sandbox user with Dataverse access and Read privilege on Plug-in Trace Log. Arrange a recent test execution with tracing enabled in that sandbox. Studio never changes tracing settings.

### Quick connection with a string or URL

1. Choose **Use a connection string**. Paste your sandbox root URL, such as `https://contoso.crm4.dynamics.com`, or paste the following example after replacing the URL and both GUIDs with your own.

   ```text
   AuthType=OAuth;Url=https://contoso.crm4.dynamics.com;TenantId=<tenant-guid>;ClientId=<client-guid>;
   ```

2. Choose **Review connection**. Check the displayed destination. Fill in any missing IDs from **Microsoft Entra → App registrations → your desktop app → Overview**. Studio looks up the organization ID automatically. If you supply `OrganizationId`, it must match the discovered organization.
3. Optionally choose **Copy connection string** to reuse the URL and IDs later. Keep these details private. Studio does not save the string. Copying places the normalized settings on your device clipboard.
4. Confirm your authorization, choose **Sign in and connect**, and complete Microsoft sign-in in your browser. Studio checks the sandbox and trace-read permission before opening the connection.
5. Open **Trace Explorer** and search for the known correlation ID. Disconnect before changing tenants. The system browser may keep its own Microsoft session after Studio closes.

Use delegated OAuth only. Leave out usernames, passwords, tokens, certificates and client secrets. The app checks the format locally, so you can try **Review connection** without signing in. Live diagnostic text remains masked.

### Other ways to connect

Choose **Sign in with Microsoft** and enter the directory and application IDs. **Discover my sandboxes** lets you choose among accessible environments. **Enter a sandbox URL** asks for an organization root URL and organization GUID. The Power Platform environment ID is a different identifier. All three paths require a matching sandbox in Microsoft discovery.

This evaluation supports commercial-cloud sandboxes. Production environments, live unmasking and diagnostic export are outside its scope. See the desktop guide in the source archive for architecture, test commands and verification limits.
