"""Reconcile T24 search snapshots against the frozen, synthetic phase 0 inputs."""
import argparse
import json
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from itertools import groupby
from pathlib import Path
from statistics import median_low

HERE = Path(__file__).resolve().parent
FIXTURES = HERE.parent / "fixtures"
EXPECTED = HERE / "expected.json"
MINUTE = timedelta(minutes=1)


@dataclass(frozen=True)
class Sample:
    name: str
    request: str | None
    correlation: str | None
    duration: int | None
    exception: bool | None
    start: datetime | None
    created: datetime


def stats(rows, partial=False):
    times = sorted(row.duration for row in rows if row.duration is not None and row.duration >= 0)
    positive = [row for row in rows if row.exception is True]
    unknown = sum(row.exception is None for row in rows)
    return {
        "executions": len(rows),
        "requests": len({row.request for row in rows} - {None}),
        "correlations": len({row.correlation for row in rows} - {None}),
        "isolated": sum(row.correlation is None for row in rows),
        "knownExceptions": len(positive),
        "unknownExceptions": unknown,
        "affectedCorrelations": len({row.correlation for row in positive} - {None}),
        "exceptions": None if partial or unknown else len(positive),
        "timed": len(times),
        "medianMs": median_low(times) if times and not partial else None,
        # Nearest rank at 95% excludes the largest floor(n / 20) observations.
        "p95Ms": times[-1 - len(times) // 20] if len(times) >= 20 and not partial else None,
        "longestMs": max(times, default=None),
        "sumMs": sum(times) if times else None,
    }


def breakdown(rows, start, width):
    # Scan each half-open interval independently. Count IDs across all matching
    # rows separately, including those whose execution began before the window.
    bins = {}
    for number in range(16):
        low = start + number * width
        selected = [row for row in rows if low <= (row.start or row.created) < low + width]
        if selected:
            bins[str(number)] = stats(selected)
    # Each type in these fixtures has one step, message, primary table and mode.
    ordered = sorted(rows, key=lambda row: row.name)
    groups = {name: stats(list(group)) for name, group in groupby(ordered, key=lambda row: row.name)}
    return {
        "totals": stats(rows),
        "groups": groups,
        "fallback": sum(row.start is None for row in rows),
        "outside": len(rows) - sum(bucket["executions"] for bucket in bins.values()),
        "buckets": bins,
    }


def reconcile():
    fixture = json.loads((FIXTURES / "contract.json").read_text(encoding="utf-8"))
    source = json.loads((FIXTURES / "rows.json").read_text(encoding="utf-8"))["value"]
    anchor = datetime.fromisoformat(fixture["anchor"])
    by_type = {row["typename"]: row for row in source}

    def sample(alias):
        row = by_type[fixture["aliases"][alias]]
        start = row["performanceexecutionstarttime"]
        return Sample(row["typename"], row["requestid"], row["correlationid"],
                      row["performanceexecutionduration"], row["hasexception"],
                      datetime.fromisoformat(start) if start else None, datetime.fromisoformat(row["createdon"]))

    stock = [sample(key) for key in "ABCD"]
    # Perturb the same rows to check missing data, a genuine zero, a creation
    # fallback, an isolated exception and an execution outside the trend period.
    sparse = [
        replace(stock[0], duration=None, exception=None, start=anchor - 17 * MINUTE),
        replace(stock[1], duration=0, exception=None),
        replace(stock[2], exception=None),
        stock[3],
        replace(sample("F"), request=None, correlation=None),
    ]
    # Phase 0 froze the SKU durations in execution order. The v4 UAT import
    # starts 17 minutes before the anchor, with children every 105 milliseconds.
    catalog = fixture["catalog"]
    origin = anchor - 17 * MINUTE
    sku = []
    for number, ms in enumerate(catalog["durationsMs"]):
        start = origin + timedelta(milliseconds=16 + 105 * number)
        sku.append(Sample(catalog["typeName"], str(number), "catalog", ms, False, start,
                          start + timedelta(milliseconds=ms + 4 + (number + 2) % 3)))
    unresolved = [replace(row, exception=True if index < 2 else None) for index, row in enumerate(sku)]
    return {
        "empty": stats([]),
        "stock": breakdown(stock, anchor - MINUTE, timedelta(milliseconds=16)),
        "catalog": breakdown(sku, origin, timedelta(milliseconds=160)),
        "sparse": breakdown(sparse, anchor - 16 * MINUTE, MINUTE),
        "nineteen": stats(sku[:19]),
        "twenty": stats(sku[:20]),
        "partial": stats(sku, partial=True),
        "unresolved": stats(unresolved),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="regenerate expected.json after reviewing inputs")
    args = parser.parse_args()
    expected = reconcile()
    if args.write:
        EXPECTED.write_text(json.dumps(expected, indent=2) + "\n", encoding="utf-8")
    elif not EXPECTED.exists() or json.loads(EXPECTED.read_text(encoding="utf-8")) != expected:
        raise SystemExit("Analytics reference mismatch. Review the frozen fixtures and cases before using --write.")
    for key in ("catalog", "stock", "sparse"):
        print(key, expected[key]["totals"])
    print("Wrote expected.json" if args.write else "Verified expected.json")


if __name__ == "__main__":
    main()
