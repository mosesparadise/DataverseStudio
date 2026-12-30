"""T28. Validate a fictional on-call rota and exercise review. No calendar or paging integration."""
from datetime import datetime
import json
from pathlib import Path

import rollout


INPUT = Path(__file__).with_name("schedule.json")
ROLES = ["Service owner", "Product", "Security", "Environment owner", "Operations", "Support", "QA"]
AGENDA = [
    "Reconcile the candidate, scope, access denials and incident counts with the rehearsal record.",
    "Review pilot failures, latency, throttling, partial reads and the pause before Linden.",
    "Check handoffs, shutdown, rollback and invalidation of sessions, cursors and private views.",
    "Review G1–G5 evidence gaps, assign remediation by role and retain the G6 hold.",
]


def validate(data, report):
    rollout.fields(data, "scope exercise gate expansion_allowed shifts review")
    for item in (data, report):
        rollout.require(item["scope"] == "synthetic" and item["gate"] == "hold"
                        and item["expansion_allowed"] is False)
    rollout.require(data["exercise"] == "Support rotation")
    days = [cycle for cycle in report["cycles"] if cycle["exercise"] == data["exercise"]]
    shifts = data["shifts"]
    rollout.require(len(days) == 3 and type(shifts) is list and len(shifts) == 9)

    # Reserve cover for the entire planned rotation, including the blocked day.
    # A shift on the rota supplies neither traffic nor evidence of a completed cycle.
    start = datetime(2026, 12, 7)
    for i, shift in enumerate(shifts):
        day = days[i // 3]
        rollout.fields(shift, "cohort profile start end primary backup")
        rollout.require((shift["cohort"], shift["profile"]) == (day["cohort"], day["profile"]))
        if i % 3 == 0:
            rollout.require(rollout.utc(day["start"]) == start)
        rollout.require(rollout.utc(shift["start"]) == start)
        start += rollout.SHIFT
        rollout.require(rollout.utc(shift["end"]) == start)
        team = "abc"[i % 3]
        rollout.require(shift["primary"] == "sim-duty-" + team and shift["backup"] == "sim-reserve-" + team)

    meeting = data["review"]
    rollout.fields(meeting, "start end participants agenda")
    rollout.require(meeting["start"] == "2026-12-10T10:00:00Z" and meeting["end"] == "2026-12-10T10:45:00Z")
    rollout.require(meeting["participants"] == ROLES and meeting["agenda"] == AGENDA)


def review(report=None) -> dict:
    try:
        data = json.loads(INPUT.read_text(encoding="utf-8"), object_pairs_hook=rollout.unique)
        validate(data, rollout.review() if report is None else report)
        return data
    except (OSError, ValueError, RecursionError):
        raise ValueError("Cannot verify synthetic coverage and review. Release remains on hold.") from None


if __name__ == "__main__":
    print(json.dumps(review(), indent=2, ensure_ascii=False))
