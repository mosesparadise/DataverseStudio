"""T27 synthetic health review of aggregate STUDIO_READ v1 counters.

Three ordered eight-hour shifts form a support cycle. No diagnostic IDs, release
authorization or actual G4 thresholds belong here. Slow calls (at least five
seconds of server time) overlap outcomes and do not measure end-to-end latency.
"""

OUTCOMES = ("denied", "partial", "throttled", "error", "rejected", "cancelled")
METRICS = (*OUTCOMES, "slow")
FIELDS = ("total", *METRICS)
SHIFTS = 3


def _validate(row):
    if type(row) is not dict or row.keys() != set(FIELDS):
        raise ValueError("Expected only the eight synthetic read counters")
    if any(type(value) is not int or not 0 <= value <= (1 << 63) - 1 for value in row.values()):
        raise ValueError("Read counters must be nonnegative integers")
    # Each call has one outcome. The remainder is the implicit OK count.
    if sum(row[key] for key in OUTCOMES) > row["total"] or row["slow"] > row["total"]:
        raise ValueError("Inconsistent synthetic read counters")


def assess(baseline: dict, windows: list[dict]) -> dict:
    """Return evidence for a synthetic review. The caller must resolve all flags."""
    _validate(baseline)
    if baseline["total"] == 0:
        raise ValueError("The pilot baseline needs a nonzero sample")
    if type(windows) is not list or len(windows) > SHIFTS:
        raise ValueError("Expected up to three consecutive shifts")
    for row in windows:
        _validate(row)

    totals = {key: sum(row[key] for row in windows) for key in FIELDS}
    measures = {
        key: {
            "count": totals[key], "denominator": totals["total"],
            "baseline_count": baseline[key], "baseline_denominator": baseline["total"],
            "percent": 100 * totals[key] / totals["total"] if totals["total"] else None,
            "baseline_percent": 100 * baseline[key] / baseline["total"],
        }
        for key in METRICS
    }
    gaps, breaches, flags = [], [], []
    if len(windows) < SHIFTS:
        gaps.append("A full cycle requires three consecutive eight-hour shifts.")

    # All decisions use exact integer ratios. Display percentages may round.
    for shift, row in enumerate(windows, 1):
        if not row["total"]:
            gaps.append(f"Shift {shift} has no read traffic.")
            continue
        if 100 * row["partial"] > 2 * row["total"]:
            breaches.append(f"Partial reads exceeded 2% in shift {shift}.")
        if shift > 1:
            previous = windows[shift - 2]
            for key, limit in (("slow", 5), ("throttled", 3)):
                if all(100 * window[key] > limit * window["total"] for window in (previous, row)):
                    breaches.append(f"{key.capitalize()} reads exceeded {limit}% in shifts {shift - 1} and {shift}.")
        # Check shifts individually so pooled totals cannot hide a spike.
        for key in ("denied", "error"):
            if row[key] * baseline["total"] > baseline[key] * row["total"]:
                flags.append(f"{key.capitalize()} rate exceeded the pilot baseline in shift {shift}.")

    return {
        "decision": "pause" if breaches else "observe" if gaps else "review",
        "reasons": breaches + gaps, "flags": flags,
        "totals": totals, "measures": measures, "windows": [row.copy() for row in windows],
    }
