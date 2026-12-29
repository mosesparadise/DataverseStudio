# T04 · Sandbox access and review schedule

**Platform coordination** · [G0 review](README.md)

No environment owner, approved identities, pilot roster, kickoff date or calendar commitments have been supplied. This request is prepared for the owner. No provisioning, invitations or live reads have occurred. Record only the decision, alias, owner, expiry and protected ticket reference here. Keep credentials, real user and organization IDs, raw traces and exact URLs in the approved administrative system.

## Request to the Dataverse environment owner

Please authorize a limited, read-only validation of Trace Explorer in two commercial Dataverse Online sandboxes. Use synthetic business records and the same approved Entra directory for the first pass. Confirm an accountable contact, permitted window, expiry and revocation procedure. Please supply the following through the secure provisioning channel.

| Requested item | Required setup and evidence |
| --- | --- |
| Sandbox A and sandbox B | Two distinct verified organizations. Provide the administrator-confirmed resource URL, expected organization ID, tenant and region for each. Confirm Plug-in Trace Log availability, tracing setting, cleanup cadence and permission to use synthetic traces. No production connection. |
| Entra and hosting | Provide the registration owner and secure references for the approved web application, exact HTTPS callback, tenant-specific authority, delegated Dynamics CRM access, consent decision and credential store. Keep test settings separate. Exclude application-wide access and Dataverse write permissions. |
| Reader A | Permit trace summaries in A and B and the separate Studio permission for masked detail in A. Confirm the expected delegated user in each. Use A to test successful organization switch, revocation and reconnect. |
| Reader B | Permit summary investigation in A, deny masked detail by Studio policy, withhold the optional tracing-settings read where supported and exclude B from this user's catalog. This second permitted identity allows a same-profile account switch while A's response is delayed. |
| Denied identity | Permit sign-in for a negative test in A without Plug-in Trace Log read privilege. Expect denial before activation. Arrange an administrator-supervised removal and restoration of Reader A's trace privilege for a separate revocation test. |
| Known nested operation | Arrange one repeatable approved test action with two peer steps and a nested request across plug-ins, ideally reaching depth three. Supply ground truth independently of Studio. Record expected request grouping, synchronous or asynchronous execution, operation, depth, approximate interval and expected exceptions in protected evidence. Provide a comparison query executed under the same authorized visibility. |
| Safety and closure | Agree who can stop testing, disable a profile, revoke sessions, remove grants, rotate test credentials and confirm cleanup. Confirm whether screenshots and redacted network evidence are permitted. |

The sandbox owner generates any required business activity independently. Studio never creates sample business records, changes tracing settings or modifies registrations. Reader A and Reader B refer to people with separate permitted test identities. The Studio field policy applies even where the underlying Dataverse role can read both fields.

## Verification when access is granted

1. Compare configured organization with `WhoAmI` and verify the delegated user before probing a trace ID. Include an empty successful time window, a wrong organization mapping, denied trace access and an optional settings denial. A failed identity or trace check leaves no active organization. Missing settings yield Unknown coverage. See [A01–A04](../acceptance.feature).
2. Use separate browser profiles for concurrent principals. In one shared session, race a delayed response against organization switch, same-profile account switch, cancellation, logout and Back. Verify clearing across tabs and rejection of missing or stale generations. Confirm a detail-only denial keeps permitted summaries. See [H02–H03 and H09](../hosted.feature).
3. Compare unique trace IDs and operation membership with the owner's independent query promptly, before cleanup. Match one hit, expand beyond the filter, inspect conflicting candidates and explain missing events. Clock precision alone cannot establish a calibration bound. Keep live timing inference disabled pending controlled measurement and approval. See [C01–C09](../correlation.feature).
4. Stop on any cross-scope disclosure. Disable the profile and revoke affected sessions, notify the designated owner through the incident process, retain sanitized evidence and rerun all identity transitions before re-enabling. Record revocation and cleanup at test expiry.

**Current disposition** · Both environments, all three identities, registration, operation and rollback contact are awaiting an owner. G0 may review the reference while provisioning is pending. G1 requires real access, redacted results, environment owner and security approval. Additional tenants need separate consent.

## Proposed holds for the delivery lead

Week 1 starts once the owner confirms staffing. These are relative planning windows. No invitations have been sent. Confirm names, time zone, accessibility accommodations and availability before recording a booking.

| Proposed window | Reviewers | Agenda and evidence to retain |
| --- | --- | --- |
| Week 1, day 1 · 30 min | Platform, environment owner, security | Name provisioning and incident contacts, confirm approved roles, ticket reference and expiry. |
| Week 1, day 3 · 45 min | Product, support, QA | Walk through the [five review prompts](requirements.md#support-review-prompts) and record disputed examples and gap order. |
| Week 1, day 4 · 45 min | Engineering, security, platform | Review ADR-01 through ADR-06, field policy, fixtures, schemas, denial cases, limits and open budgets. |
| Week 1, day 5 · 30 min | Product, engineering and QA | Check the digest and transcripts, review decisions, record separate G0 dispositions and any restrictions. |
| Weeks 2–3 · 60 min after provisioning | Environment owner, security, QA | Execute the G1 matrix. Stop if either organization or principal cannot be independently verified. |
| Week 8 · 60 min | Product, security, operations, accessibility and QA | Review all 11 P0 controls, performance, assistive technology, rollback and pause thresholds against the candidate. Obtain pilot entry decisions. |
| Weeks 9 and 10 · five paired sessions each week, 45 min per pair | Support lead, pilot participants and observer | Reserve team capacity only. Invite participants after qualification. Alternate tool order and use equivalent synthetic cases including nested failure, missing caller, ambiguous timing and exception-only capture. |

Record at least ten scored attempts per tool. Count uncoached completions and correct uncertainty explanations separately. Keep every failure, compare paired successful handoff medians and record zero-tolerance disclosure incidents. Apply the [pilot thresholds](../../../docs/implementation-plan.md#pilot-scorecard) and retain only the approved scorecard. Rebook relative windows if prerequisites slip.
