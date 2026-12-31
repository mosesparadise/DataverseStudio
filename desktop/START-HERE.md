# Dataverse Studio · Desktop evaluation

Try all three editions against the same offline case. The applications include the .NET runtime. You do not need a VPS, a hosted Studio instance, a Dataverse solution installation or a Microsoft account for the sample.

## Open the app

Verify the SHA-256 digest against the supplied list and extract the **entire** archive into a user-owned folder. These are unsigned proof-of-concept builds. Use an approved test machine and follow its application control policy. If a build is blocked, have IT review it or build from source.

| Edition | Start here | Prerequisite |
| --- | --- | --- |
| Windows x64 · WPF | Open `DataverseStudio-Windows/Studio.Windows.exe` | Current [Microsoft Edge WebView2 Evergreen Runtime](https://developer.microsoft.com/microsoft-edge/webview2/#download) |
| Windows x64 · Avalonia | Open `DataverseStudio-Avalonia-win-x64/Studio.Avalonia.exe` | Current [Microsoft Edge WebView2 Evergreen Runtime](https://developer.microsoft.com/microsoft-edge/webview2/#download) |
| Linux x64 · Avalonia | Extract the tarball and run `./DataverseStudio-Avalonia-linux-x64/Studio.Avalonia` | X11 or XWayland, GTK 3, current WebKitGTK 4.1 and its process sandbox. Run as an ordinary user. |
| Windows x64 · Electron | Open `DataverseStudio-win32-x64/DataverseStudio.exe` | Chromium is included |
| Linux x64 · Electron | Extract the tarball and run `./DataverseStudio-linux-x64/DataverseStudio` | Graphical desktop with Chromium dependencies and sandbox support. Run as an ordinary user. |

Keep the engine and resources beside the app. The shell starts and stops its own private local engine. Opening the engine executable by itself will not open Studio.

### Avalonia controls and setup

The bottom bar identifies the browser and adjusts the whole workspace. Use **−** or **+** to change zoom and select the percentage to reset. The keyboard shortcuts are **Ctrl −**, **Ctrl +** and **Ctrl 0**. The waterfall has its own independent time scale.

On Debian 13, install the runtime with `sudo apt install libwebkit2gtk-4.1-0 bubblewrap xdg-dbus-proxy` if needed. A desktop session with X11 support is required. Keep the `web-extensions` folder and both native libraries in place. If sandbox startup fails, check your distribution's WebKitGTK and user namespace support with IT. Leave sandboxing enabled.

## Compare editions in five minutes

1. Choose **Explore sample data**, then **Connect to Sales UAT**. The active connection should show Sales UAT.
2. Open **Trace Explorer** and choose **Run sample trace**. Select **Warehouse.ValidateAllocation**.
3. Check the four executions across three request IDs. The correlation spans **225 ms**. Compare the waterfall, tree and list, then return to the failing execution. Overlapping durations can add up to more than the elapsed span.
4. Open **Trace messages** and look for `Requested units = 8`. Select **Expand**, then **Exception**. Check for `0x80040265`, search for `CheckQuantity`, and try **Next frame**. Press **Esc** to return.
5. In **Environments**, choose **Connect to Service QA**. Run the sample again and select **Wingtip.IssueTicket**. Expect only two executions, even though this sample reuses the correlation ID. Sales UAT details must disappear.
6. Choose **Disconnect**. Expect the original connection screen. Close the app and repeat in another edition.

## Connect an approved sandbox

In a configured copy you need only a work or school account. You can skip the environment URL, tenant ID, client ID and app registration. Live Microsoft sign-in and Dataverse access still need verification.

1. Select **Sign in with Microsoft**. Choose your work or school account in the system browser and complete any MFA or consent prompts. If your organization requires approval, contact its administrator. To stop, choose **Cancel** in Studio and close the sign-in tab.
2. Return to Studio. Check the signed-in account and review the enabled commercial Dataverse sandboxes in that directory. Use **Search environments** to filter by name or host. Studio waits for you to choose, even if there is only one match.
3. Check the host, then choose **Connect** for an approved sandbox. Studio verifies the organization and your permission to read Plug-in Trace Log. If an environment denies trace access, Studio clears the connection and lets you choose another sandbox.
4. Open **Trace Explorer** and search for a known correlation ID from a recent traced execution. Studio never changes tracing settings.
5. To use another directory or account, choose **Sign out** from the picker or **Disconnect** from an active session, then sign in again. The browser may retain its own Microsoft session.

If Studio finds no eligible sandboxes, check your account and sandbox access. Discovery covers one directory per session. For guest access in another directory, try **Use an environment URL**.

If your copy shows a publisher setup message, obtain a configured package from the publisher. **Publishers** can follow [one-time setup](PUBLISHER-SETUP.md) for all three editions. The offline sample and advanced options remain available in unconfigured copies.

### Quick connection with a string or URL

For guest access or a single-tenant Studio registration, choose **Use an environment URL**. Paste the sandbox HTTPS root, such as `https://contoso.crm4.dynamics.com`, without a page path, query or fragment. Confirm access and select **Sign in with Microsoft**. Studio targets the sandbox's directory and verifies the matching organization.

Alternatively, select **Use a connection string** and paste a URL or this form with your actual sandbox.

```text
AuthType=OAuth;Url=https://contoso.crm4.dynamics.com;
```

Choose **Review connection**. In a configured copy, Studio handles both IDs. If you paste an explicit tenant or client ID, Studio keeps the custom registration and asks for the other ID. Unconfigured packages also require both IDs here.

```text
AuthType=OAuth;Url=https://contoso.crm4.dynamics.com;TenantId=<tenant-guid>;ClientId=<client-guid>;
```

Optionally supply an `OrganizationId` to require that exact discovered organization. Choose **Copy connection string** for later reuse. Studio does not save the string. Confirm access and select **Sign in and connect**.

Use delegated OAuth only. Leave out usernames, passwords, tokens, certificates and client secrets. Studio checks the format locally.

### Other ways to connect

Choose **Advanced sign-in** for an approved custom desktop registration. Enter the directory and application IDs. **Discover my sandboxes** lists accessible environments. **Enter a sandbox URL** asks for a root URL and organization GUID. The Power Platform environment ID is a different identifier. All live paths require Microsoft discovery, the desktop `http://localhost` redirect and Dynamics CRM delegated `user_impersonation`.

This evaluation supports commercial-cloud sandboxes. Live diagnostic text stays masked. Production environments, live unmasking and diagnostic export are outside its scope.
