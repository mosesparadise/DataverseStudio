# Dataverse Studio

Dataverse Studio is a web workspace for investigating Microsoft Dataverse operations. **Trace Explorer** is its first module. It expands a match into the available executions for one organization and correlation, including other plug-ins, messages, tables and depths.

## Current prototype

Open [Dataverse Studio v4](v4/Dataverse-Studio-v4.html) or see the [v4 walkthrough and test instructions](v4/README.md). The [v4 local connector](v4/server/README.md) supports switching approved Dataverse organizations, tenants and accounts. The hosted service and client live in [hosted/](hosted/README.md).

## Desktop proof of concept

Compare [WPF with WebView2, Electron and Avalonia](desktop/README.md) using the same Trace Explorer, correlation worker and .NET read path. After [one-time publisher setup](desktop/PUBLISHER-SETUP.md), users [sign in with Microsoft and choose a sandbox](desktop/START-HERE.md#connect-an-approved-sandbox) in their signed-in directory. No environment URL, IDs or personal app registration are required. All three editions also support URL entry, OAuth connection strings, advanced sign-in and an [offline sample](desktop/START-HERE.md#compare-editions-in-five-minutes). The desktop evaluation leaves the hosted release gates unchanged.

## Phase 0 · v4 reference

Product and Engineering [approved G0](specs/001-trace-explorer/phase-0/README.md) on 2026-12-29. The v4 build, all 16 requirements, their priorities and six architecture decisions form the implementation baseline.

## Phase 1 · Verified connections and access

[Phase 1](docs/implementation-plan.md#4-phase-1-verified-connections-and-access) delivers the [hosted workspace](hosted/README.md), delegated verification and permission controls. See the [G1 evidence record](specs/001-trace-explorer/phase-1/README.md). The approved [external Linux VPS design](specs/001-trace-explorer/phase-1/hosting.md) uses Caddy and Docker Compose. Microsoft Entra and Dataverse continue to enforce delegated access. [Sandbox provisioning](specs/001-trace-explorer/phase-0/access-request.md) and live G1 verification remain open.

The [v4 verification guide](tools/phase0/README.md) describes the isolated test setup. Once the dependencies are installed, run `python3 tools/phase0/verify.py` from the repository root. No tenant credentials are needed.

## Phase 2 · Search and correlation reads

Open **Trace Explorer** after connecting. Search one UTC interval or one typed identifier, open a match and follow the correlation across requests and depths. The hosted viewer preserves the original search during expansion and supports cancellation and resume. [Reproduce the synthetic checks and review G2](specs/001-trace-explorer/phase-2/README.md). Trace reads default to disabled until live verification. G1 and G2 remain open.

## Phase 3 · Correlation and protected inspection

Follow one execution through the waterfall, operation tree and sortable list. Caller explanations, original matches and the selected inspector stay together across views. Eligible readers can request one masked field at a time. [Review the Phase 3 synthetic walkthrough](specs/001-trace-explorer/phase-3/README.md) for the v4 comparison, interaction recording, limits of the current mask and gate decisions. Hosted clock precision is unverified, so inferred links are disabled there. G3 approval is pending.

## Phase 4 · Qualification and pilot rehearsal

The [Phase 4 review](specs/001-trace-explorer/phase-4/README.md) includes synthetic response times, the accessible keyboard walkthrough, an isolated [emergency stop and rollback drill](specs/001-trace-explorer/phase-4/t19.md) and a fictional [pilot scorecard](specs/001-trace-explorer/phase-4/t20.md). G1, G2 and G3 are open. G4 has no live pilot or sign-off. Keep hosted trace reads disabled.

## Phase 5 · Authorized workspace and analytics

The [Phase 5 review](specs/001-trace-explorer/phase-5/README.md) covers private search templates, exact recipient-authorized links, tab-only bookmarks and notes, group comparison and report drill-down. The synthetic catalog check keeps 24 original matches and the 82 ms P95 while showing 25 related executions. All optional features default off. G1–G4 remain open and G5 awaits review.

## Phase 6 · Staged release and support

[Review the G6 hold](specs/001-trace-explorer/phase-6/README.md), [operator runbook](specs/001-trace-explorer/phase-6/runbook.md) and [internal release notes](specs/001-trace-explorer/phase-6/release-notes.md). The synthetic rehearsal covers candidate verification, rollback, support cycles and handover. G1–G5 are open. No live users or environments have been enabled.

## Current documents and implementation plan

| File | Purpose |
| --- | --- |
| [Product requirements](docs/product-requirements.md) | Users, outcomes, web and desktop trade-offs, priorities, acceptance criteria and release gates. |
| [Technical design](docs/technical-design.md) | Production architecture, identity, data contracts, correlation rules, paging, operational controls, prototype boundaries and the migration path. |
| [Phased SDD plan](docs/implementation-plan.md) | Seven delivery phases with staffing assumptions, acceptance evidence, rollout and fallback. |
| [Work backlog](specs/001-trace-explorer/backlog.csv) | 28 sequenced work items with leads, dependencies, scenario tags and gates. |
| [Hosted acceptance examples](specs/001-trace-explorer/hosted.feature) | Release cases for access controls, reporting, recovery, links and pilot outcomes. |
| [Reference verification](specs/001-trace-explorer/baseline.md) | Reproducible v4 checks, artifact identities and limits of the evidence. |
| [First specification](specs/001-trace-explorer/spec.md) | How to use the requirement IDs, review acceptance examples and close gaps before a live pilot. |
| [Environment and security scenarios](specs/001-trace-explorer/acceptance.feature) | Connection checks, isolation, access revocation and partial reads. |
| [Correlation scenarios](specs/001-trace-explorer/correlation.feature) | Grouping, caller inference, selection, timing and incomplete evidence. |
| [Current connection guide](v4/server/README.md) | Exact registration, dependencies, profile configuration, live verification and limitations. |

Run `python3 specs/001-trace-explorer/check_traceability.py` from the repository root to check requirement, task, dependency and acceptance links. For the current application tests use the [v4 build instructions](v4/README.md).
