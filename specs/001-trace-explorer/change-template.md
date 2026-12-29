# Feature change record

Copy this record into a feature branch. Replace bracketed prompts. Keep the same identifiers in the implementation review and test evidence.

## Identity

- Work item, requirement, scenario and gate [IDs]
- Status and revision [Draft, Ready, In progress, In verification, Accepted or Blocked]
- Responsible role, reviewer and decision date [names and date]
- Predecessors and outstanding decisions [IDs, due date and owner]

## User outcome and scope

[Who needs what and why. Identify affected modes, tenant and account boundary, prerequisites, exclusions and measured success.]

## Examples

| Case | Given | When | Then |
| --- | --- | --- | --- |
| Successful path | [fixture] | [action] | [observable result] |
| Denial or expiry | [capability] | [action] | [what stays visible and what must clear] |
| Ambiguous or incomplete evidence | [missing input] | [action] | [status and suppressed conclusions] |

## Design and tests

[Record API request, response, identity binding, field handling, UI transitions, loading and retry behavior, rejected inputs, data lifetime, accessibility impact and rollback. Explain any alternatives and decision.]

[Identify the current characterization check or failing target test, fixtures, test layer, integration evidence and owner. Add a new scenario tag to the backlog if the requirement changes.]

## Review

[Link code, test run, sanitized evidence, documentation revision and gate record. Note unresolved risks, next action and review date. Record acceptance or hold.]
