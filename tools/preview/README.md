# Dataverse Studio synthetic preview

This opt-in executable runs the built client against the ASP.NET Core test host. All sign-ins, Dataverse reads, trace messages and exceptions are fictional. Use fictional values only. Keep this package separate from pilot deployments.

## Build and run

Use Bash, .NET 10 SDK, Node 24, Python 3.12 and the [hosted prerequisites](../../hosted/README.md). Start at the repository root. Choose a new output folder. Dashboard generation verifies the Phase 6 candidate fingerprint before publishing the preview.

```sh
dotnet restore hosted/Studio.slnx --locked-mode
(cd hosted/client && npm ci --ignore-scripts)
bash tools/preview/build.sh "$HOME/Dataverse-Studio-Local"
env -u CODEX_PREVIEW_HOST dotnet "$HOME/Dataverse-Studio-Local/app/Studio.Web.Tests.dll"
```

With the package already staged, only ASP.NET Core Runtime 10 is required. Keep port 3000 free. Open [Studio](http://127.0.0.1:3000/) on this computer. Ctrl+C stops the host and clears the in-memory sessions. Local testing binds only to loopback. The optional `CODEX_PREVIEW_HOST` variable is reserved for the authenticated personal Cloud preview with an exact provider-assigned hostname.

## Reproduce the diagnostic reader

1. Connect to Sales UAT, open Trace Explorer and choose Test scenarios. Run Trace D and open Warehouse.ValidateAllocation.
2. Open Trace messages. Check the eight requested units and five available units. Expand the view and inspect the lines. Open Exception and verify the stock failure. Change the execution and confirm that the old text disappears.
3. Return to Test scenarios and choose Preview modes, then Summary only. Reconnect to Sales UAT and repeat the search. The reader can inspect summaries but has no protected field controls.
4. Select Full preview to restore both sandboxes. Connect to Service QA and run Stock correlation. The two Wingtip records reuse Sales identifiers. Service QA grants summary access only. Its results must never display the Sales allocation failure.

Mode switches replace this browser’s isolated session, clearing its views and notes. The host admits up to 24 independent browser sessions and reclaims sessions idle for more than 90 minutes. A mode change can reuse its slot even at capacity.

## Isolation

Only `-p:StudioPreview=true` includes the launcher in the test assembly. It connects exclusively to in-memory fixtures, adds the `samples` feature to active preview sessions and uses the same authorization gates for field requests. The simulated source signals field presence with a fixed marker. The preview adapter supplies readable sample text for the authorized row and field. Normal builds and the shipping service use their own diagnostic policy.
