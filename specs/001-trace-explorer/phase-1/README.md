# Dataverse Studio · G1 review packet

**Decision pending.** [G0](../phase-0/README.md) approved the v4 baseline and an external Linux VPS. The project owner authorized synthetic testing while infrastructure is pending. Phase 1 delivered hosted connection management. The [v4 prototype](../../../v4/README.md) remains the correlation reference. No live test results or release approval are recorded here.

## What is ready for review

| Item | Engineering evidence | Evidence outstanding |
| --- | --- | --- |
| T05 · Catalog and private host | [HTTPS and configuration](t05.md), [VPS guide](../../../deploy/vps/README.md) | Approved test VPS, HTTPS origin, registration and private settings |
| T06 · Delegated connection | [Certificate, PKCE and probe tests](t06.md) | Complete the [identity matrix](t06-live-matrix.md) with administrator records |
| T07 · Account isolation | [Browser, stale-response and cancellation tests](t07.md) | Repeat switching, sign-out, expiry and Back with the approved accounts |
| T08 · Permissions | [Denial, redaction and masking report](t08.md) | Confirm live withdrawal of access and review the field policy, masking examples and audit retention |

Reproduce the [service and client suites](../../../hosted/README.md). The Phase 1 verification run passed **45 catalog, 182 web, 16 client and 14 Chromium tests** with synthetic identities. A synthetic issuer or a passing TLS check cannot verify tenant consent, a private deployment or the intended Dataverse user.

## Complete the restricted review

1. **Platform** completes [T04](../phase-0/access-request.md). Confirm an approved Linux VPS, isolated callback, two sandbox aliases and identities, consent, operational owner and rollback window. Keep private configuration outside this repository.
2. **Environment owner** compares organization and user bindings with trusted administrator records for each alias, including an empty trace table, withheld settings and a wrong organization. Revoke a permitted test identity's trace read, then return to its Studio tab. Verify the first denied read revokes the generation. Reauthorize only after confirming old links and cookies no longer work.
3. **Security** reviews direct API denials from an operator without investigation rights, a summary-only reader and a masked reader. Collect a sanitized network inventory limited to operation, status, duration, response property names and test alias. Do not attach HAR files, raw URLs, screenshots of customer data, cookies or credentials.
4. **Reviewers** record the decisions below in the protected change record. Reject misrouting, unexpected credentials or disclosed content. Disable affected profiles, revoke sessions and repeat all identity transitions after correction.

| Decision | Record privately |
| --- | --- |
| Environment owner | Reviewer, date, build digest, signed identity matrix and evidence reference |
| Security reviewer | Reviewer, date, denial and sanitized network references, approved field list, masking and retention decisions |
| G1 | Pass or hold, review date, unresolved risks and conditions |

**Next phase.** The owner authorized [Phase 2 synthetic engineering](../phase-2/README.md) while provisioning is pending. Live Phase 2 verification requires G1, the approved summary projection, two stable datasets and an independent comparison query. Record the reference interval and treatment of late or expired rows before testing live.
