# Enable Microsoft sign-in and sandbox discovery for the desktop apps

**Before connecting a live sandbox**, review the [Windows access policy](../specs/002-desktop/phase-8/access-policy.md). The publisher ID enables sign-in and discovery. A separate machine-managed grant and Dataverse privileges control investigation and masked inspection.

**For the Studio publisher.** Include the public ID of one multitenant Studio desktop registration in each package. If you already use that registration for URL sign-in, reuse the same `Studio.Desktop.clientid` file. Users sign in with Microsoft and choose a sandbox without supplying URLs or IDs. Customer organizations can require consent, assignment, verified publishers and MFA. Users still need permission to read Plug-in Trace Log.

This proof of concept targets **commercial Microsoft cloud sandboxes**. It uses a system browser, authorization code with PKCE and an in-memory cache. It requires no Studio web server, client secret, certificate or installation in Dataverse. Microsoft’s [Dataverse quickstart](https://github.com/microsoft/PowerApps-Samples/blob/master/dataverse/webapi/CSharp-NETx/QuickStart/Program.cs) reserves its shared example registration for samples. Use a registration you control.

## 1. Choose a registration method

Use one of the following routes. If you already own a suitable registration for Studio, review its settings against the portal instructions and use it.

### Microsoft Entra portal

1. Sign in to the [Entra admin center](https://entra.microsoft.com/) as someone who can register applications in the publisher directory. Check the selected directory.
2. Open **Identity → Applications → App registrations → New registration**. Enter **Dataverse Studio Desktop**. Choose **Accounts in any organizational directory** to support the Microsoft `organizations` sign-in endpoint. Register the app. If policy requires a single-tenant registration, use **Use an environment URL** or **Advanced sign-in** to target the specific directory.
3. Under **Authentication**, add the **Mobile and desktop applications** platform. Enter the custom redirect URI `http://localhost` and save. MSAL chooses a temporary local port. Leave implicit grants disabled. No password or device-code flow is required.
4. Under **API permissions**, add **Dynamics CRM → Delegated permissions → user_impersonation**. The resource app ID is `00000007-0000-0000-c000-000000000000`. Remove the default Microsoft Graph User.Read permission if this new registration has it. Studio needs no Graph permission or application permissions. Dynamics CRM delegation allows acting as the user. Studio limits its own Dataverse requests to reads.
5. Under **Overview**, copy the **Application (client) ID**. Save just this GUID on a single line in a UTF-8 plain-text file named `Studio.Desktop.clientid`. In Windows turn on **View → Show → File name extensions** to avoid adding `.txt`. Keep tenant IDs, passwords, tokens and secrets out of the file. Skip to step 2 below.

### Azure Cloud Shell helper

If you already use Azure CLI, the included [register-studio.sh](register-studio.sh) generates the same file without entering a GUID. Use an approved publisher directory where the Dynamics CRM service principal is available. This method needs permission to read the directory and create an application and its enterprise application. The portal route above also works without Cloud Shell.

1. Open [Azure Cloud Shell](https://shell.azure.com/) in **Bash**, check the directory and upload the reviewed script. Run `bash register-studio.sh`.
2. Review the publisher tenant and requested settings before typing `CREATE`. This creates one organizational multitenant application and its home service principal. It grants no consent, creates no secret and does not change customer directories.
3. Download the generated `Studio.Desktop.clientid` file. Keep it with the publisher build inputs. If the script reports an existing registration, inspect it in the portal and follow step 5 above.
4. If the application was created but enterprise application verification failed, allow for directory replication. Confirm the directory and look for the app in **Enterprise applications**. If it is missing, the publisher administrator can run the commands below in the same directory. Use the second command only after confirming the service principal is absent. Do not repeat app registration.

```bash
az ad sp show --id "$(cat Studio.Desktop.clientid)" --query appId --output tsv
az ad sp create --id "$(cat Studio.Desktop.clientid)" --output none
```

## 2. Configure each package once

Close Studio and extract each complete archive into its own directory. Put the same `Studio.Desktop.clientid` file **beside Studio.Engine.exe** on Windows or **beside Studio.Engine** on Linux. These evaluation builds can be configured without recompiling.

| Edition | File path within extracted folder |
|---|---|
| Windows WPF | `DataverseStudio-Windows\engine\Studio.Desktop.clientid` |
| Windows Avalonia | `DataverseStudio-Avalonia-win-x64\engine\Studio.Desktop.clientid` |
| Linux Avalonia | `DataverseStudio-Avalonia-linux-x64/engine/Studio.Desktop.clientid` |
| Windows Electron | `DataverseStudio-win32-x64\resources\engine\Studio.Desktop.clientid` |
| Linux Electron | `DataverseStudio-linux-x64/resources/engine/Studio.Desktop.clientid` |

Alternatively, when building from source, pass the file as the last argument to `desktop/build.mjs`. Follow the [build instructions](README.md#build-from-a-clean-checkout). Protect the configuration from modification together with the application. Package and sign the configured files before distributing to users. The application ID is public, but replacing it changes the identity displayed during consent.

## 3. Verify the configured package

1. Launch the app. Confirm **Sign in with Microsoft** is the primary action and no URL or ID fields are required. If the button is missing, check the file name, contents and folder and restart. Microsoft verifies the registration during live sign-in.
2. Select **Sign in with Microsoft**. Check the application name, publisher and requested permissions in the system browser. Follow tenant policy if administrator approval is required. Some tenants restrict consent to [verified publishers](https://learn.microsoft.com/entra/identity-platform/publisher-verification-overview).
3. Complete sign-in with an authorized work or school account. Check that the picker lists only enabled commercial sandboxes in the signed-in directory. Search by name or host. No trace data should load before **Connect**.
4. Connect to a known sandbox and verify the account, organization and a known correlation in Trace Explorer. Repeat with a user who lacks trace-read access and confirm Studio refuses the connection. Verify that **Sign out** or **Disconnect** clears the previous account's environments. Repeat in each edition.
5. For a guest sandbox in another directory, select **Use an environment URL** and enter its HTTPS root. Studio needs a matching resource and specific Microsoft directory in the Dataverse challenge. If a proxy strips that information, testers can use **Advanced sign-in** with an approved registration.

The helper and sign-in flow were tested with synthetic responses. These unsigned evaluation builds still require native Windows, real Entra and Dataverse verification.

## Phase 8 verification record

Use one reviewed registration across WPF, Avalonia and Electron. On each package, check the unconfigured landing screen, the configured screen, a permitted return, a cancelled prompt and a denied consent result. A denied user should see how to request organizational approval and must receive no environment data. Verify the public ID and publisher privately with the tenant administrator. Retain only the approved evidence reference, client version, role alias, date and outcome in the release record. Replace all three packages together if the publisher registration changes.

The build tests exercise the presence and absence of a fictional public identifier in disposable copies. Only a real, approved sign-in verifies tenant configuration.
