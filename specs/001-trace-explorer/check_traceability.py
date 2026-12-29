"""Cross-check the v4 plan, PRD, ledger, examples and Phase 0 evidence matrix."""
from collections import Counter
from pathlib import Path
import csv
import re
import sys

HERE = Path(__file__).resolve().parent
DOCS = HERE.parents[1] / "docs"
# Update these review boundaries deliberately when the approved scope changes.
PRIORITIES = {"P0": 11, "P1": 4, "Reference": 1}
TASKS = {f"T{i:02}" for i in range(1, 29)}
EXAMPLES = {f"{kind}{i:02}" for kind, n in (("A", 6), ("C", 9), ("H", 17))
            for i in range(1, n + 1)}
CLASSIFICATIONS = {"Demonstrated", "Partially demonstrated", "Proposed"}
errors = []


def check(condition, message):
    if not condition:
        errors.append(message)


def read(name):
    return name.read_text(encoding="utf-8")


def same_ids(actual, expected, label):
    missing = sorted(expected - actual)
    extra = sorted(actual - expected)
    check(not missing, f"{label} missing {', '.join(missing)}.")
    check(not extra, f"{label} has unexpected {', '.join(extra)}.")


items = re.findall(r"^### ([A-Z]+-\d{2}) · (P0|P1|Reference) ·", read(DOCS / "product-requirements.md"), re.M)
reqs = dict(items)
check(len(items) == len(reqs), "Requirement headings must have unique IDs.")
check(Counter(reqs.values()) == PRIORITIES, f"Expected 16 PRD requirements with priorities {PRIORITIES}.")
entries = re.findall(r"^\| ([A-Z]+-\d{2}) \| (G\d+) \|", read(HERE / "spec.md"), re.M)
ledger = dict(entries)
check(len(entries) == len(ledger), "Duplicate requirement in verification ledger.")
same_ids(ledger.keys(), reqs.keys(), "Verification ledger")
by_id = {}
phase = None
for line in read(DOCS / "implementation-plan.md").splitlines():
    if line.startswith("## "):
        header = re.match(r"## \d+\. Phase (\d+) ", line)
        phase = header.group(1) if header else None
    task = re.fullmatch(r"\| (T\d+) · ([^|]+) \| (.+) \|", line)
    if task:
        tid, owner, body = task.groups()
        check(tid not in by_id, f"Duplicate work ID {tid} in the plan.")
        by_id[tid] = (phase, owner, body)
same_ids(by_id.keys(), TASKS, "Implementation plan")
scenarios = {}
for feature in sorted(HERE.glob("*.feature")):
    body = read(feature)
    tags = re.findall(r"^[ \t]*(@[^\n]+)\n[ \t]*Scenario(?: Outline)?:", body, re.M)
    check(len(tags) == len(re.findall(r"^[ \t]*Scenario(?: Outline)?:", body, re.M)),
          f"Missing tags in {feature.name}.")
    for tagset in tags:
        check(all(x.startswith("@") for x in tagset.split()), f"Malformed tags in {feature.name}: {tagset}")
        label, *refs = [x.removeprefix("@") for x in tagset.split()]
        check(re.fullmatch(r"[A-Z]\d{2}", label) and label not in scenarios, f"Invalid or repeated scenario {label}.")
        check(refs and set(refs) <= reqs.keys(), f"{label} has unknown or missing requirement tags.")
        check(len(refs) == len(set(refs)), f"{label} repeats a requirement tag.")
        scenarios[label] = set(refs)
same_ids(scenarios.keys(), EXAMPLES, "Feature files")

# Invert the feature tags so a valid example attached to the wrong requirement
# cannot pass merely because both IDs appear somewhere in the matrix.
matrix = set()
links = 0
for line in read(HERE / "phase-0" / "requirements.md").splitlines():
    if not re.match(r"^\|\s*[A-Z]+-\d+", line):
        continue
    cells = [c.strip() for c in line.strip().strip("|").split("|")]
    if len(cells) != 6:
        errors.append(f"{cells[0]} requires six evidence matrix columns.")
        continue
    rid, priority, status, review, evidence, gap = cells
    check(rid not in matrix, f"Duplicate matrix row for {rid}.")
    matrix.add(rid)
    check(priority == reqs.get(rid), f"{rid} matrix priority disagrees with the PRD.")
    check(status in CLASSIFICATIONS, f"{rid} has invalid classification '{status}'.")
    check(evidence and gap, f"{rid} needs both reference evidence and a gap or acceptance decision.")
    gate, _, labels = review.partition(" · ")
    check(gate == ledger.get(rid), f"{rid} matrix first gate disagrees with the ledger.")
    tags = labels.split()
    check(tags and len(set(tags)) == len(tags), f"{rid} has missing or repeated matrix examples.")
    expected = {"@" + sid for sid, refs in scenarios.items() if rid in refs}
    same_ids(set(tags), expected, f"{rid} matrix")
    links += len(tags)
same_ids(matrix, reqs.keys(), "Evidence matrix")
check(links == 51, f"Expected 51 requirement-to-example links in v4, found {links}.")

seen, covered, linked = set(), set(), set()
with (HERE / "backlog.csv").open(encoding="utf-8-sig", newline="") as f:
    for row in csv.DictReader(f):
        tid = row["ID"]
        req = set(row["Requirements"].split())
        ex = set(row["Scenarios"].split())
        gate = row["Gate"]
        for field in ("Requirements", "Scenarios", "Predecessors"):
            values = row[field].split()
            check(len(values) == len(set(values)), f"{tid} has duplicate links in {field}.")
        check(tid not in seen and tid in by_id, f"Duplicate or unexpected task {tid}.")
        check(by_id.get(tid) == (row["Phase"], row["Lead"], row["Work and acceptance"]),
              f"Plan and backlog disagree on the phase, lead or acceptance text of {tid}.")
        check(set(row["Predecessors"].split()) <= seen, f"{tid} has a missing, cyclic or later predecessor.")
        check(gate == "G" + row["Phase"], f"Invalid gate for {tid}.")
        check(req and req <= reqs.keys(), f"{tid} has invalid requirement links.")
        check(ex and ex <= scenarios.keys(), f"{tid} has invalid scenario links.")
        check(req <= set().union(*(scenarios.get(s, set()) for s in ex)),
              f"{tid} needs an example for each linked requirement.")
        seen.add(tid)
        linked.update(ex)
        covered.update(r for r in req if ledger.get(r) == gate)
same_ids(seen, by_id.keys(), "Backlog")
same_ids(covered, reqs.keys(), "First-gate work")
same_ids(linked, scenarios.keys(), "Backlog scenario coverage")
if errors:
    sys.exit("\n".join(errors))
print(f"Traceability OK. {len(reqs)} requirements, {len(seen)} tasks, {len(scenarios)} scenarios, "
      f"{links} matrix links. No product tests were run.")
