# Gate decision record

Create one record per gate and candidate. Restrict operational evidence to approved reviewers. Never include raw traces, authentication material or sensitive identifiers.

- Gate, release, build ID and review date [required]
- Candidate scope, directory aliases, roles and dataset version [required]
- Reviewer names, responsible owner and rollback contact [required]
- Decision [Pending, Pass or Hold]
- Open defects and restrictions [severity, disposition, owner, due date]
- Rollback or disable procedure and rehearsal reference [required]

| Requirement | Scenario and run | Expected | Observed | Result | Reviewer |
| --- | --- | --- | --- | --- | --- |
| [ID] | [tag, build, protected evidence link] | [criterion] | [sanitized result] | [Pass, Fail, Blocked] | [role] |

## Pilot qualification and outcomes

Complete for G4 and retain with G6. Separate pilot entry and outcome approvals. Include at least 100 warm runs per task, counts of throttled and failed runs and the chosen pause thresholds. Record keyboard, zoom and screen reader results.

| Measure | Target | Observed |
| --- | --- | --- |
| P95 for 250 rows | ≤3 seconds | Pending |
| P95 for 1,000-row investigation | ≤5 seconds | Pending |
| P95 for local selection | ≤200 milliseconds | Pending |
| Uncoached completion | ≥90 percent, at least 10 attempts per tool | Pending |
| Accurate uncertainty explanations | ≥90 percent | Pending |
| Paired handoff improvement | ≥30 percent | Pending |
| Unauthorized disclosures | Zero | Pending |

Record paired completions, baseline and Studio medians, unsuccessful attempts, incidents and limitations. Calculate improvement as 100 × (baseline median − Studio median) ÷ baseline median. A nonpositive baseline or missing comparison requires remeasurement.

## Decision and follow up

[Record the accountable roles’ decision, exact authorized scope, any disabled features, support coverage, next review and linked regression work. A failed mandatory control holds the gate.]
