"""T27. Assess fixed synthetic support exercises. No authorization or rollout API."""
from datetime import datetime, timedelta
import hashlib
import json
from pathlib import Path

import candidate
import health
import pilot

HERE = Path(__file__).resolve().parent
INPUT = HERE / "cycles.json"
CATALOG = candidate.ROOT / "hosted/Studio.Catalog.Tests/catalog.fixture.json"
CATALOG_SHA = "3ade8b67a9d37b1b1e270abd2da47caeaa66570d6405a69086d2dc4344d8536f"
STAGES = (("Orchid support", "sales-uat"), ("Harbour support", "service-qa"),
          ("Linden support", "sales-uat"))
EXERCISES = (("Support rotation", 3), ("Partial cycle", 1), ("Population incident", 1), ("Healthy rotation", 3))
STOP = {
    "disclosure": "Unauthorized disclosure",
    "tenant_mismatch": "Directory mismatch",
    "organization_mismatch": "Organization mismatch",
    "unsupported_caller": "Unsupported caller presented as fact",
    "wrong_population": "Incorrect report population",
}
SHIFT = timedelta(hours=8)


def require(ok):
    if not ok:
        raise ValueError("Invalid or incomplete synthetic rollout record")


def fields(item, keys):
    require(type(item) is dict and item.keys() == set(keys.split()))


def unique(items):
    result = dict(items)
    require(len(items) == len(result))
    return result


def utc(value):
    require(type(value) is str)
    stamp = datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ")
    require(stamp.isoformat() + "Z" == value)
    return stamp


def profiles():
    # Exercise only the two reviewed sandbox fixtures. No operator settings are read.
    raw = CATALOG.read_bytes()
    require(hashlib.sha256(raw).hexdigest() == CATALOG_SHA)
    catalog = json.loads(raw)["profiles"]
    require(len({p["tenantId"] for p in catalog}) == 1)
    require(len({p["organizationId"] for p in catalog}) == 2)
    return {p["profileKey"] for p in catalog if p["environmentType"] == "Sandbox" and p["investigatorIds"]}


def decide(metrics, incidents, prior, scores):
    # An urgent incident always wins, including in an unfinished or blocked cycle.
    urgent = [STOP[c] for c in incidents if c in STOP]
    if scores["disclosures"]:
        urgent.append("Disclosure in pilot evidence")
    if urgent:
        return "stop", urgent
    if prior != "review":
        if metrics["totals"]["total"]:
            return "stop", ["Reads reached a blocked cohort."]
        return "blocked", ["The preceding cohort has no complete, qualifying support cycle."]
    reasons = list(metrics["reasons"])
    if not scores["thresholds_met"]:
        reasons.append("Pilot thresholds missed or insufficient paired evidence.")
    if incidents:
        reasons.append("Incident review required.")
    reasons.extend(metrics["flags"])
    if metrics["decision"] == "pause" or incidents or metrics["flags"] or not scores["thresholds_met"]:
        return "pause", reasons
    if metrics["decision"] == "observe":
        return "observe", reasons
    require(metrics["decision"] == "review")
    return "review", ["Full simulated cycle observed. Eligible for rehearsal review only."]


def evaluate(data, scores):
    fields(data, "mode baseline baselineIncidents exercises")
    require(type(data["baselineIncidents"]) is int and 0 <= data["baselineIncidents"] <= 100)
    require(data["mode"] == scores["mode"] == "synthetic" and scores["expansion_allowed"] is False)
    allowed = profiles()
    require(type(data["exercises"]) is list and len(data["exercises"]) == len(EXERCISES))
    output = []
    for exercise, (name, count) in zip(data["exercises"], EXERCISES, strict=True):
        fields(exercise, "name cycles")
        require(exercise["name"] == name)
        stages = exercise["cycles"]
        require(type(stages) is list and len(stages) == count)
        prior = "review"
        earliest = None
        for number, record in enumerate(stages):
            fields(record, "cohort profile start observedThrough shifts incidents")
            cohort, profile = STAGES[number]
            require((record["cohort"], record["profile"]) == (cohort, profile) and profile in allowed)
            start = utc(record["start"])
            end = utc(record["observedThrough"])
            require(earliest is None or start >= earliest)
            earliest = start + 3 * SHIFT
            shifts = record["shifts"]
            require(type(shifts) is list and len(shifts) <= 3 and end == start + len(shifts) * SHIFT)
            metrics = health.assess(data["baseline"], shifts)
            incidents = record["incidents"]
            require(type(incidents) is list and len(incidents) <= 100 and
                    all(type(c) is str and (c in STOP or c == "other") for c in incidents))
            decision, reasons = decide(metrics, incidents, prior, scores)
            incident_counts = {"events": len(incidents), "reads": metrics["totals"]["total"],
                               "baselineEvents": data["baselineIncidents"], "baselineReads": data["baseline"]["total"]}
            output.append({"exercise": name, "cohort": cohort, "profile": profile,
                           "start": record["start"], "observedThrough": record["observedThrough"],
                           "incidentCounts": incident_counts, "incidents": incidents, "health": metrics, "decision": decision, "reasons": reasons})
            prior = decision
    return output


def review():
    scores = pilot.review()
    cases = json.loads(INPUT.read_text(encoding="utf-8"), object_pairs_hook=unique)
    return {"scope": "synthetic", "gate": "hold", "expansion_allowed": False,
            "candidate": candidate.verify()["fingerprint"], "pilot": scores, "cycles": evaluate(cases, scores)}


if __name__ == "__main__":
    print(json.dumps(review(), indent=2, allow_nan=False))
