"""H16. Check the fictional rehearsal without accepting diagnostic text or granting pilot entry."""
import argparse
import json
from fractions import Fraction
from pathlib import Path
from statistics import median


ROOT = Path(__file__).parent
TOOLS = ("baseline", "studio")
CASES = ("nested", "missing", "ambiguous", "exceptions")
RESULTS = ("correct", "wrong_target", "wrong_environment", "timeout", "abandoned")
ATTEMPT = {"variant", "seconds", "result", "coached", "explained", "incident"}


def require(condition):
    if not condition:
        raise ValueError("Invalid synthetic scorecard.")


def unique(items):
    data = dict(items)
    require(len(data) == len(items))
    return data


def load(text):
    return json.loads(text, object_pairs_hook=unique)


def validate(data):
    require(type(data) is dict and set(data) == {"mode", "pairs"} and data["mode"] == "synthetic")
    pairs = data["pairs"]
    require(type(pairs) is list)
    for index, pair in enumerate(pairs):
        require(type(pair) is dict and set(pair) == {"case", "first", *TOOLS})
        require(pair["case"] in CASES and pair["first"] == TOOLS[index % 2])
        for tool in TOOLS:
            attempt = pair[tool]
            require(type(attempt) is dict and set(attempt) == ATTEMPT)
            require(attempt["variant"] == ("A" if tool == pair["first"] else "B"))
            require(type(attempt["seconds"]) is int and 0 < attempt["seconds"] <= 86_400)
            require(attempt["result"] in RESULTS and attempt["incident"] in ("none", "other", "disclosure"))
            require(type(attempt["coached"]) is bool and type(attempt["explained"]) is bool)
    return pairs


def number(value):
    return int(value) if value.denominator == 1 else round(float(value), 6)


def score(data):
    pairs = validate(data)
    count = len(pairs)
    failures, incidents = [], []
    successful = []
    summary = {"mode": "synthetic", "attempts_per_tool": count}
    for tool in TOOLS:
        summary.update({tool + "_completed": 0, tool + "_accurate": 0, tool + "_explained": 0})
    for index, pair in enumerate(pairs, 1):
        matched = True
        for tool in TOOLS if pair["first"] == "baseline" else reversed(TOOLS):
            attempt = pair[tool]
            accurate = attempt["result"] == "correct"
            completed = accurate and not attempt["coached"]
            summary[tool + "_accurate"] += int(accurate)
            summary[tool + "_completed"] += int(completed)
            summary[tool + "_explained"] += int(attempt["explained"])
            key = {"pair": index, "case": pair["case"], "tool": tool}
            if not completed:
                matched = False
                failures.append({**key, "reason": "coached" if accurate else attempt["result"],
                                 "seconds_to_stop": attempt["seconds"]})
            if attempt["incident"] != "none":
                incidents.append({**key, "category": attempt["incident"]})
        if matched:
            successful.append(pair)

    baseline = studio = reduction = None
    if successful:
        # Medians of the same pairs, never the median of per-pair improvements.
        baseline, studio = (median(Fraction(p[t]["seconds"]) for p in successful) for t in TOOLS)
        reduction = (baseline - studio) * 100 / baseline
    disclosures = sum(i["category"] == "disclosure" for i in incidents)
    criteria = {
        "attempts": count >= 10,
        "case_coverage": {pair["case"] for pair in pairs} == set(CASES),
        "timing_evidence": len(successful) >= 10,
        "uncoached_completion": count > 0 and 10 * summary["studio_completed"] >= 9 * count,
        "uncertainty": count > 0 and 10 * summary["studio_explained"] >= 9 * count,
        "median_reduction": reduction is not None and reduction >= 30,
        "no_disclosures": disclosures == 0,
    }
    return {
        **summary, "paired": len(successful),
        "baseline_median_s": number(baseline) if successful else None,
        "studio_median_s": number(studio) if successful else None,
        "reduction_percent": number(reduction) if successful else None,
        "failures": failures, "disclosures": disclosures, "incidents": incidents,
        "criteria": criteria, "thresholds_met": all(criteria.values()),
        "expansion_allowed": False, "decision": "hold_synthetic_only",
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="compare against the reviewed fixture result")
    args = parser.parse_args()
    try:
        result = score(load((ROOT / "rehearsal.json").read_text(encoding="utf-8")))
        text = json.dumps(result, indent=2) + "\n"
        if args.check:
            if text != (ROOT / "scorecard.expected.json").read_text(encoding="utf-8"):
                raise SystemExit("Rehearsal scorecard mismatch. Review the changed fixture or calculation.")
            print("Synthetic scorecard verified. Live pilot and expansion remain blocked.")
        else:
            print(text, end="")
    except (OSError, ValueError, RecursionError):
        raise SystemExit("Rejected rehearsal file. Check the closed synthetic schema.") from None


if __name__ == "__main__":
    main()
