# Dataverse Studio v4 · Trace Explorer

Open [Dataverse-Studio-v4.html](Dataverse-Studio-v4.html) in a current desktop browser. The standalone version contains the UI, correlation engine, sample records and icons. It works offline. Download and open the HTML locally if a document viewer only displays the source.

For a Microsoft sign-in, use the [local connector setup guide](server/README.md). The connector serves this same interface from `http://localhost:4317`. No credentials or real records are included.

[Trace Explorer](images/trace-explorer.png) · [Evidence in focus mode](images/call-path.png) · [Environments](images/environments.png)

## Five investigations to try

1. **Nested exception** — Start on Contoso Production in the demo. The first account update has six executions across three request IDs. Choose **Inspect**, then **Next** to visit the three recorded exceptions. The sequence prioritizes deeper executions and then earlier starts. It cannot establish which exception caused the failure. Select the HTTP dependency to inspect a synthetic dependency span.
2. **One hit, four executions** — Switch to **Contoso UAT** and search for `ValidateAllocation`. The matching execution stays highlighted. **Evidence** shows two possible links in the path from `ReserveStock` through `RecalculateAvailability`. Both are labeled inferred. Select any caller, then use **1 matched · Show** to return. Select **225 ms observed** to compare the 200 ms longest execution, 390 ms cumulative duration and 220 ms covered by at least one execution.
3. **Ambiguous caller** — In UAT, search for `Order pricing`. Open **Ambiguous** and inspect the two candidates. Neither becomes the parent. Search for `CheckCredit` to see a 32 ms duration without a known start or a measurable window.
4. **Report to trace** — Open **Analytics** in UAT. Find `Catalog.NormalizeSku`. Its 24 timed rows yield an 82 ms nearest-rank P95. Select the plug-in to see all 25 executions, including the unfiltered catalog import. The result count and KPI cards continue to describe the 24 matching rows.
5. **Account scope** — Switch back to the Contoso Production demo and use **Accounts** to choose the support reader. The metadata-only preview removes message bodies, exception text and synthetic instrumentation. This is a UI simulation. Only the connector can verify Dataverse access.

The bundled sample spans 7 environments in 4 fictional tenants, 15 guided scenarios, 10,277 executions and 1,130 dependency spans. The synthetic archive is anchored on 29 December 2026. Its history is independent of real Dataverse retention. **Demo activity** adds five groups until reload.

## Workspace controls

- Use **/** for search, **Ctrl/⌘ K** for Quick find, arrow keys to move across tabs and **Esc** to dismiss a dialog or exit investigation focus. Focus mode leaves the environment and account visible.
- Drag the separators for results, operation labels or the graph and inspector. With a separator focused, use arrow keys, Home, End or Enter to reset. Use **Zoom to fit** after zooming. The metrics can be collapsed. At phone widths use **Groups** and **Investigation** to switch panes.
- In the demo, filters must match the same execution. A complete GUID can locate a record outside the selected date window. Opening a result keeps related operations visible. In connected mode, choose **Correlation ID**, **Request ID** or **Trace log ID**, enter a GUID and press Enter. **Filter results** narrows metadata already in the browser. One-hour reads are the default. Changing the range or choosing **Recent traces** restores a time-based query.
- **Import logs** accepts a Dataverse Web API `value` array, a plain array or a Studio JSON export up to 5 MB and 5,000 rows. Import a single organization per file when organization IDs are absent. A second import replaces the first. Files stay in memory. The app ignores externally supplied parent claims, configuration fields and continuation links. Reimport uses native fields, so simulated instrumentation links do not round-trip.
- Demo bookmarks, search views and preferences use browser storage where available. A browser may limit storage for local files. Store no sensitive information in notes, saved searches or exported diagnostics. Demo exports support JSON and CSV. Filtered exports include the matching groups with their available context. CSV omits trace bodies.

## Reading the evidence

| Signal | Interpretation |
| --- | --- |
| Correlation | Scope is environment, organization when supplied, and correlation ID. Rows with missing or zero correlations stay isolated. Multiple operations can share a correlation. |
| Request | Compatible members of one request stay peers. Conflicting contexts are separated. A missing request ID does not supply a caller. |
| Explicit | Trusted sample instrumentation supplies a parent execution or dependency identity. Contradictory and cyclic claims are rejected. |
| Inferred | A calibrated sample has one synchronous caller at the previous depth that strictly contains the child after timing uncertainty. The original engine is unchanged. |
| Unresolved | Missing, ambiguous, incomplete, asynchronous and uncertain evidence stays visible. Native live and imported timestamps have no verified tolerance, so timing inference is disabled. |
| Duration | Observed window uses known start and end times. Nested work can overlap. Neither cumulative duration nor the window establishes end-user latency. |
| Outcome | An exception is an observation. The absence of details cannot establish a successful commit. Logging settings observed at sign-in may differ from historical settings. |

KPI trends use 16 equal intervals. Individual correlations can appear in multiple intervals. Percentiles use nearest rank, require a complete read and need at least 20 timed rows for P95. Counts from partial reads describe only observed rows. The search list stays bounded while the selected correlation is read separately. Studio flags incomplete expansions and keeps any original hits omitted by the page limit.

## Live connector

Use Node.js 22 or later and follow [server/README.md](server/README.md) to configure the application registration, delegated Dataverse permission, verified organization IDs and secret environment variables. Both [single-tenant](server/environments.example.json) and [multi-tenant](server/environments.multi-tenant.example.json) profiles are included.

```sh
cd server
npm ci
npm start
```

Open **http://localhost:4317/** on the same computer. Select an approved environment and sign in with Microsoft. Without configured profiles, Studio offers the demo. The demo's **Add environment** flow is simulated. Real profiles come from the connector's administrator-controlled configuration. Use the account menu to switch or disconnect. Each connection replaces the previous one in this browser session. A new selection must pass identity, organization and trace-read checks.

Use a trusted, approved sandbox. The service only reads Dataverse. **Raw trace messages and exception details are unmasked.** They are loaded on demand. Full payload exports are disabled in live mode. Live bookmarks and notes remain in the tab until reload, disconnect or account change. A copied link contains environment and record identifiers and requires an authorized connection. Protect links and clipboard contents.

This is a single-user prototype. Do not expose the local listener as a shared service. Production deployment requires a separate security review, masking, operational logging and retention controls. Authentication and Dataverse behavior were tested with simulated responses. Verify sign-in, tenant consent, organization matching, logging and a known correlation in an authorized sandbox before relying on live results.

## Build and verify

Edit the files in `src/` and run the following commands from this folder.

```sh
node build.mjs
node --test tests/*.js
cd server
npm ci
npm test
```

The standalone build needs Node.js only. For offline browser checks, install Playwright for Python and Chromium, then run `python3 tests/offline-ui.py` from the top-level folder. The test blocks network access. For the connector browser walkthrough, follow the separate Playwright setup in [server/README.md](server/README.md) and run `npm run smoke` from `server/` with port 4317 free. This walkthrough uses simulated Entra and Dataverse responses and ignores local credentials.

The main modules are `src/engine.js` for the original correlation algorithm, `core.js` for normalization and graph construction, `data.js` and `workspace.js` for fixtures and profiles, `views.js` and `insights.js` for investigations and reports, `layout.js` for responsive panel controls, `connector.js` for session-scoped reads and `app.js` for application state. The source package includes a reproducible standalone build, tests and screenshots.

