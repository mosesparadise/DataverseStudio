# Dataverse Studio

Dataverse Studio is a web workspace for investigating Microsoft Dataverse operations. **Trace Explorer** is its first module. It expands a match into the available executions for one organization and correlation, including other plug-ins, messages, tables and depths.

## Current prototype

Open [Dataverse Studio v4](v4/Dataverse-Studio-v4.html) or see the [v4 walkthrough and test instructions](v4/README.md). The [v4 local connector](v4/server/README.md) supports switching approved Dataverse organizations, tenants and accounts. Use the `v4/` folder for the current build and tests.

## Phase 0 · v4 reference

Product and Engineering [approved G0](specs/001-trace-explorer/phase-0/README.md) on 2026-12-29. The v4 build, all 16 requirements, their priorities and six architecture decisions form the implementation baseline.

## Phase 1 · Verified connections and access

[Phase 1](docs/implementation-plan.md#4-phase-1-verified-connections-and-access) delivers the [hosted workspace](hosted/README.md), delegated verification and permission controls. See the [G1 evidence record](specs/001-trace-explorer/phase-1/README.md). The hosted client currently supports connection management. Search, correlation and inspection remain available in the v4 prototype only. The approved [external Linux VPS design](specs/001-trace-explorer/phase-1/hosting.md) uses Caddy and Docker Compose. Microsoft Entra and Dataverse continue to enforce delegated access. [Sandbox provisioning](specs/001-trace-explorer/phase-0/access-request.md) and live G1 verification remain open.

The [v4 verification guide](tools/phase0/README.md) describes the isolated test setup. Once the dependencies are installed, run `python3 tools/phase0/verify.py` from the repository root. No tenant credentials are needed.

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
