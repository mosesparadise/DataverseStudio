"""Rehearse identity and isolation with the binaries from all three Windows apps."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import xml.etree.ElementTree as ET

import windows

HOSTS = {"wpf", "avalonia", "electron"}
SUITES = ("Identity", "Engine")


def required(suite):
    """Require named evidence, even if filtering or a broken adapter returns success."""
    if suite == "Identity":
        identity = "Studio.Identity.Tests.IdentityTests."
        return {
            "Studio.Identity.Tests.ProtectedCacheTests.WindowsDpapiProtectsTheKeyRingAndReopensForCurrentUser",
            identity + "Picker_uses_the_signed_in_directory_only_and_pins_both_silent_and_interactive_sandbox_grants",
            identity + "Refresh_uses_the_existing_account_and_replaces_changed_or_revoked_targets(prompt: True)",
            identity + "Refresh_rejects_account_drift_before_using_the_discovery_grant(prompt: True)",
            identity + "Ignore_results_of_cancelled_authentication_even_if_the_provider_succeeds",
            identity + 'Required_interaction_cannot_silently_continue_after_denial_or_cancellation(reason: "consent_required", code: "authentication_required")',
        }
    if suite != "Engine":
        raise ValueError("Unknown suite")
    session = "Studio.Engine.Tests.SessionTests."
    # Phase 9 uses the same per-package test hosts. A filtered suite cannot
    # silently lose evidence for interrupted or incomplete investigations.
    expected = {
        "Studio.Engine.Tests.Phase9SearchTests.Fixed_window_and_exact_ids_reconcile_with_independent_rows",
        "Studio.Engine.Tests.Phase9SearchTests.Expansion_retains_hit_and_restores_out_of_window_context",
        "Studio.Engine.Tests.Phase9SearchTests.Deleted_hit_never_selects_a_sibling",
        "Studio.Engine.Tests.Phase9SearchTests.Incomplete_exception_projection_preserves_unknowns",
        "Studio.Engine.Tests.Phase9RecoveryTests.Cancelled_page_can_resume_and_lost_acknowledgement_can_replay_once_without_io",
        "Studio.Engine.Tests.Phase9RecoveryTests.Changed_filtered_page_keeps_explicit_absences_and_new_identifiers",
        session + "Shared_identifiers_recheck_recipient_and_never_transfer_read_handles",
        session + "C06_literal_diagnostics_are_confined_to_offline_samples",
        session + "L01_role_changes_and_reused_trace_ids_do_not_transfer_field_access",
        session + "L01_original_field_requests_are_rejected_before_transport_even_for_masked_readers",
        session + "L02_expired_investigations_and_sessions_reject_late_bodies",
        session + "L02_masking_failure_releases_no_original_or_diagnostic_text",
        session + "L02_markup_and_overlong_fields_return_only_safe_truncated_markers",
        session + "Throttling_retains_remaining_delay_and_the_original_retry_deadline",
        session + "Ten_minute_cursor_expiry_requires_restart_without_another_source_read",
        "Studio.Engine.Tests.TraceEntitlementTests.Windows_policy_requires_administrative_ownership_and_no_delegated_writers",
        session + "Changing_organization_cancels_a_pending_read",
        session + "Grant_expiry_cancels_inflight_work_without_polling_and_forces_discovery",
        session + "Signout_keeps_hints_isolated_by_subject_and_directory_and_forget_clears_only_the_active_owner",
        session + "Revocation_before_or_during_a_detail_fetch_discards_its_result(late: True)",
        session + "Permission_loss_during_retry_backoff_prevents_another_field_request",
        session + "Signing_in_again_does_not_restore_the_old_handles_or_private_workspace",
        session + "Forget_cancels_delayed_read_and_signs_out",
    }
    for alias in ("sales-uat", "service-qa"):
        expected.add("Studio.Engine.Tests.SandboxMatrixTests.Reused_identifiers_resolve_to_independent_operations_and_known_failures"
                     f'(alias: "{alias}")')
        for role in ("reader", "summary", "denied"):
            expected.add(session + "Role_matrix_applies_to_direct_commands_on_both_sandboxes"
                         f'(alias: "{alias}", identity: "{role}")')
    return expected


def verify_report(path, suite):
    results = ET.parse(path).findall(".//{*}UnitTestResult")
    names = {item.get("testName") for item in results}
    if not required(suite) <= names or any(item.get("outcome") != "Passed" for item in results):
        raise ValueError(f"Incomplete, failed or skipped synthetic {suite} checks")
    return len(results)


def exercise(engine, stage, suite):
    """Load the packaged assemblies into isolated test hosts, never modify an application."""
    project = f"Studio.{suite}.Tests"
    folder = stage / suite
    shutil.copytree(Path("desktop", project, "bin/Release/net10.0"), folder)
    libraries = ["Studio.Identity.dll"]
    if suite == "Engine":
        libraries.append("Studio.Engine.dll")
    for name in libraries:
        shutil.copyfile(engine / name, folder / name)
    results = folder / "results"
    results.mkdir()
    subprocess.run(["dotnet", "vstest", folder / (project + ".dll"), f"--ResultsDirectory:{results}",
                    "--Logger:trx;LogFileName=checks.trx"], check=True, timeout=180)
    for name in libraries:
        if windows.digest(engine / name) != windows.digest(folder / name):
            raise ValueError("Mismatched assembly after test")
    return verify_report(results / "checks.trx", suite)


def receipt(counts, fingerprints, revision, run_id):
    if (set(counts) != HOSTS or set(fingerprints) != HOSTS or
            not re.fullmatch("[a-f0-9]{40}", revision) or not re.fullmatch("[1-9][0-9]*-[1-9][0-9]*", run_id)):
        raise ValueError("Incomplete host comparison")
    for host, suites in counts.items():
        if (set(suites) != set(SUITES) or suites != counts["wpf"] or
                any(suites[key] < len(required(key)) for key in SUITES) or
                not re.fullmatch("[a-f0-9]{64}", fingerprints[host])):
            raise ValueError("Inconsistent per-host evidence")
    return {
        "scope": "synthetic", "g8": "open", "liveVerified": False,
        "revision": revision, "run": run_id,
        "hosts": {host: {"inventorySha256": fingerprints[host], "passed": suites,
                         "nativeOfflineWalkthrough": "passed", "twoSandboxRoleCases": 6}
                  for host, suites in counts.items()},
    }


def rehearse(root):
    import phase8_native
    if sys.platform != "win32" or os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("STUDIO_TEST_RUNNER") != "github-hosted":
        raise ValueError("Use only the isolated Windows CI runner")
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    if revision != os.environ["GITHUB_SHA"]:
        raise ValueError("Unexpected comparison checkout")
    run_id = os.environ["GITHUB_RUN_ID"] + "-" + os.environ["GITHUB_RUN_ATTEMPT"]
    expected = json.loads((root / "inputs.json").read_text(encoding="utf-8"))
    if set(windows.APPS) != HOSTS or windows.inspect_apps(root) != expected:
        raise ValueError("Incomplete or changed Windows build")
    work = root / "phase8"
    work.mkdir()
    counts, fingerprints = {}, {}
    for host, (folder, _, relative, _) in windows.APPS.items():
        print("Testing packaged libraries", host, flush=True)
        engine = root / "apps" / folder / relative
        counts[host] = {suite: exercise(engine, work / host, suite) for suite in SUITES}
        data = json.dumps(expected[folder], sort_keys=True, separators=(",", ":")).encode()
        fingerprints[host] = hashlib.sha256(data).hexdigest()
    phase8_native.run(root, windows.APPS, revision, run_id)
    if windows.inspect_apps(root) != expected:
        raise ValueError("A packaged application changed during testing")
    evidence = receipt(counts, fingerprints, revision, run_id)
    if head := os.environ.get("PR_REVISION"):
        if not re.fullmatch("[a-f0-9]{40}", head):
            raise ValueError("Unexpected review revision")
        evidence["pullRequestHead"] = head
    report = json.dumps(evidence, indent=2)
    print("Phase 8 synthetic comparison", report)
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as summary:
        summary.write("### Phase 8 synthetic comparison · G8 remains open\n\n"
                      "Test hosts used synthetic identity and network adapters. Native windows used offline data. "
                      "Microsoft sign-in, live permissions and Windows 11 25H2 device verification are pending.\n\n"
                      "```json\n" + report + "\n```\n")


if __name__ == "__main__":
    rehearse(Path(sys.argv[1]).resolve())
