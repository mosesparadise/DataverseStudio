"""Reproduce T33 from the reviewed Windows evidence. This never grants approval."""
import json

import phase7
import phase7_metrics as metrics
import windows

EVIDENCE = phase7.RECORD.parent
SAFETY = ("access", "isolation", "closure")
CREDIT = {
    "fidelity": {"correlation": 5, "reader": 5, "switch": 5},
    "accessibility": {"sharedInput": 4, "nativeKeyboard": 4, "nativeZoom": 4,
                      "nativePointerAndScroll": 4, "screenReader": 4},
    "servicing": {"externalBrowserServicing": 10, "frameworkBrowserControl": 10, "packageAudit": 5},
    "installation": {"windowsX64": 5, "bundledBrowser": 5},
}


def score(observations, records):
    summary = metrics.summarize(records)
    if observations.keys() != (set(windows.APPS) | {"run"}) or observations["run"] != records["run"]:
        raise ValueError("Unmatched package or observations")
    amounts = {}
    results = {}
    for host, data in summary.items():
        row = observations[host]
        checks = {key for group in CREDIT.values() for key in group}
        if (row.keys() != checks | set(SAFETY) | {"zipBytes"} or
                any(row[k] is not None and type(row[k]) is not bool for k in checks) or
                not metrics.integer(row["zipBytes"], 1) or data["medianWorkingSetBytes"] <= 0):
            raise ValueError("Incomplete or invalid comparison evidence")
        amounts[host] = {"size": row["zipBytes"], "startup": data["medianReadyMs"],
                         "memory": data["medianWorkingSetBytes"]}
    for host, values in amounts.items():
        row = observations[host]
        if any(row[k] != "pass" for k in SAFETY):
            results[host] = {"eligible": False, "total": None}
            continue
        points = {name: sum(weight for k, weight in group.items() if row[k] is True)
                  for name, group in CREDIT.items()}
        # Keep the three measured reference values fixed even if a host is excluded.
        points.update({k: 10 * min(m[k] for m in amounts.values()) / v for k, v in values.items()})
        results[host] = {"eligible": True, **{k: round(v, 2) for k, v in points.items()},
                         "total": round(sum(points.values()), 2)}
    return results


def published():
    return score(metrics.load(EVIDENCE / "observations.json"), metrics.load(EVIDENCE / "lifecycle.json"))


if __name__ == "__main__":
    print(json.dumps(published(), indent=2))
