"""Verify the frozen T12 search results using only Python, SQLite and raw synthetic rows."""
import argparse
import json
import sqlite3
from contextlib import closing
from pathlib import Path


HERE = Path(__file__).resolve().parent
FIXTURES = HERE.parents[2] / "hosted" / "Studio.Web.Tests" / "Fixtures"
REFERENCE = HERE / "reference.json"


def interval(**filters):
    query = {"kind": "createdOn", "from": "2026-12-29T09:00:00.000Z", "to": "2026-12-29T10:00:00.000Z"}
    if filters:
        query["predicates"] = filters
    return query


STOCK = {"kind": "correlationId", "id": "c87dd1f8-2da3-4a71-a276-da5d1151a640"}
CHILD = interval(classPrefix="Warehouse.ValidateAllocation", message="Create", primaryTable="new_allocation",
                 mode="synchronous", minDepth=3, minDurationMs=20, exceptionPresence="present")
CASES = [
    ("interval", "contoso", interval()),
    ("stock", "contoso", STOCK),
    ("request", "contoso", {"kind": "requestId", "id": "670bf626-5d23-4286-a809-8a93f6f7e795"}),
    ("child", "contoso", CHILD),
    ("wingtip-stock", "wingtip", STOCK),
    ("h04-none", "contoso", interval(classPrefix="Boundary.Match", minDepth=3)),
    ("h04-start", "contoso", interval(classPrefix="Boundary.Match")),
    ("present", "contoso", interval(exceptionPresence="present")),
    ("absent", "contoso", interval(exceptionPresence="absent")),
    ("isolated-i", "contoso", {"kind": "traceLogId", "id": "10000000-0000-4000-8000-000000000005"}),
    ("isolated-j", "contoso", {"kind": "traceLogId", "id": "10000000-0000-4000-8000-000000000006"}),
    ("zero-duration", "contoso", interval(mode="asynchronous", minDurationMs=0)),
    ("wingtip-interval", "wingtip", interval()),
    ("wingtip-child", "wingtip", CHILD),
]


def load(db):
    db.execute("""CREATE TABLE traces (
        dataset TEXT, plugintracelogid TEXT NOT NULL, correlationid TEXT, requestid TEXT,
        createdon TEXT, typename TEXT, messagename TEXT, primaryentity TEXT, mode INTEGER,
        depth INTEGER, duration INTEGER, exceptiondetails TEXT, PRIMARY KEY (dataset, plugintracelogid)
    )""")
    for dataset in ("contoso", "wingtip"):
        raw = json.loads((FIXTURES / f"{dataset}.json").read_text(encoding="utf-8"))
        db.executemany("""INSERT INTO traces VALUES (
            :dataset, :plugintracelogid, :correlationid, :requestid, :createdon, :typename,
            :messagename, :primaryentity, :mode, :depth, :performanceexecutionduration, :exceptiondetails
        )""", ({**row, "dataset": dataset} for row in raw))
        print(f"{dataset}: {len(raw)} source rows")


def evaluate(db, name, dataset, query):
    # The fixtures have millisecond precision. Compare instants, since some
    # timestamps omit .000 and sorting their literal strings misorders D and E.
    conditions = ["dataset = :dataset"]
    params = {"dataset": dataset}
    if query["kind"] == "createdOn":
        conditions += ["julianday(createdon) >= julianday(:start)", "julianday(createdon) < julianday(:end)"]
        params.update(start=query["from"], end=query["to"])
        predicates = {
            "classPrefix": "instr(typename, :classPrefix) = 1",
            "message": "messagename = :message",
            "primaryTable": "primaryentity = :primaryTable",
            "mode": "mode = :mode",
            "minDepth": "depth >= :minDepth",
            "minDurationMs": "duration >= :minDurationMs",
            "exceptionPresence": "(exceptiondetails IS NOT NULL) = :exceptionPresence",
        }
        choices = {"mode": {"synchronous": 0, "asynchronous": 1}, "exceptionPresence": {"present": 1, "absent": 0}}
        for key, value in query.get("predicates", {}).items():
            conditions.append(predicates[key])
            params[key] = choices[key][value] if key in choices else value
    else:
        column = {"correlationId": "correlationid", "requestId": "requestid", "traceLogId": "plugintracelogid"}
        conditions.append(column[query["kind"]] + " = :id")
        params["id"] = query["id"]
    records = db.execute("SELECT plugintracelogid, typename, exceptiondetails IS NOT NULL FROM traces WHERE "
                         + " AND ".join(conditions) + " ORDER BY julianday(createdon) DESC, plugintracelogid ASC",
                         params).fetchall()
    rows = [key for key, _, _ in records]
    exceptions = [key for key, _, present in records if present]
    print(f"{name:18}  matches={len(rows)}  exceptions={len(exceptions)}")
    return {"name": name, "dataset": dataset, "query": query, "rows": rows,
            "exceptions": exceptions, "classes": [label for _, label, _ in records]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="replace reference.json after reviewing a fixture change")
    args = parser.parse_args()
    with closing(sqlite3.connect(":memory:")) as db:
        load(db)
        results = [evaluate(db, *case) for case in CASES]
    if args.write:
        REFERENCE.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")
        print(f"Wrote {len(results)} cases to reference.json")
    elif not REFERENCE.exists() or json.loads(REFERENCE.read_text(encoding="utf-8")) != results:
        raise SystemExit("Reference mismatch. Review the raw fixtures and query cases before using --write.")
    else:
        print(f"Verified {len(results)} cases against reference.json")


if __name__ == "__main__":
    main()
