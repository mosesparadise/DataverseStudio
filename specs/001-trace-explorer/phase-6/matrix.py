"""Review T25 test declarations against the PRD and feature tags. Runs no product tests."""

from collections import Counter
from pathlib import Path
import json
import re
import sys


HERE = Path(__file__).resolve().parent
SPEC = HERE.parent
ROOT = SPEC.parents[1]
PRIORITIES = {"P0": 11, "P1": 4, "Reference": 1}
LIVE_HOLDS = ["G1", "G2", "G3", "G4", "G5"]
# Three scenarios use tests named before the convention of including the scenario ID.
LEGACY = {
    "C04": "T16 · v4 credit verification has duration but no start or inferred interval",
    "C05": "partial reads and unknown clock resolution block all inferred edges",
    "H01": "test_import_content_safety_and_export",
}
# Policy gaps need both the original behavior and the hosted countercheck.
# The threshold simulator alone cannot stand in for a measured H10 replay.
REQUIRED = {
    "A05": "v4/server/server.test.mjs::partial results and failed exception queries are visible without exposing errors",
    "C06": "v4/tests/offline-ui.py::test_matching_row_preserves_full_group_and_exception_navigation",
    "H10": "hosted/client/tests/performance.spec.ts::H10 synthetic hosted performance",
}
# Restricted to the test suites in the synthetic replay. Never run a command
# supplied in the matrix or read an arbitrary path from it.
SUITES = {
    "dotnet": "hosted/Studio.Web.Tests/*Tests.cs",
    "node": "hosted/client/tests/*.test.ts",
    "browser": "hosted/client/tests/*.spec.ts",
    "pilot": "specs/001-trace-explorer/phase-4/test_*.py",
    "v4": "v4/tests/*.test.js",
    "offline": "v4/tests/offline-ui.py",
    "adapter": "v4/server/server.test.mjs",
}


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def unique(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs), "Repeated matrix key")
    return result


def declarations(path):
    text = path.read_text(encoding="utf-8")
    if path.suffix == ".cs":
        pattern = (r"^    \[(?:Fact|Theory)\]\n(?:    \[.*\]\n)*"
                   r"    public (?:async )?(?:Task|void) (\w+)\(")
    elif path.suffix == ".py":
        pattern = r"^    def (test_\w+)\(self\):"
    else:
        # Include the opt-in H10 benchmark, which requires npm run benchmark.
        pattern = r"^(?:if \(process\.env\.STUDIO_PERF === '1'\) )?test\('([^'\n]+)',"
    return Counter(re.findall(pattern, text, re.M))


def validate(path=HERE / "matrix.json"):
    rows = json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=unique)
    headings = re.findall(r"^### ([A-Z]+-\d\d) · (P0|P1|Reference) ·",
                          (ROOT / "docs/product-requirements.md").read_text(encoding="utf-8"), re.M)
    priorities = dict(headings)
    require(len(priorities) == len(headings) and Counter(priorities.values()) == PRIORITIES,
            "Unexpected PRD requirements")
    tags = {}
    for feature in SPEC.glob("*.feature"):
        for line in feature.read_text(encoding="utf-8").splitlines():
            if line.lstrip().startswith("@"):
                scenario, *requirements = line.replace("@", "").split()
                require(scenario not in tags, "Repeated feature tag")
                tags[scenario] = sorted(requirements)
    require(isinstance(rows, dict) and rows.keys() == tags.keys() and len(tags) == 32,
            "Expected all 32 feature scenarios exactly once")
    links = sum(map(len, tags.values()))
    require(links == 51 and {r for values in tags.values() for r in values} == priorities.keys(),
            "Expected all 51 requirement links")

    sources = {str(file.relative_to(ROOT)): file for pattern in SUITES.values()
               for file in ROOT.glob(pattern) if file.is_file() and file.resolve() == file}
    observed = {}
    checks = set()
    counts = Counter()
    for scenario, row in rows.items():
        require(isinstance(row, dict) and set(row) == {"requirements", "coverage", "review", "tests"},
                f"{scenario} invalid matrix fields")
        require(row["requirements"] == tags[scenario], f"{scenario} wrong requirements")
        require(isinstance(row["review"], str) and row["review"].strip(), f"{scenario} missing review")
        coverage = row["coverage"]
        require(coverage in ("synthetic", "partial", "reference"), f"{scenario} invalid coverage")
        require((coverage == "reference") == (scenario == "H01"), f"{scenario} incorrect reference scope")
        if scenario in ("A05", "C06", "H08", "H10", "H11", "H16"):
            require(coverage == "partial", f"{scenario} still requires separate acceptance evidence")
        counts[coverage] += 1
        tests = row["tests"]
        require(isinstance(tests, list) and tests and all(isinstance(t, str) for t in tests)
                and len(tests) == len(set(tests)), f"{scenario} invalid or duplicate test list")
        if scenario in REQUIRED:
            require(REQUIRED[scenario] in tests, f"{scenario} required test missing")
        direct = False
        for check in tests:
            filename, _, name = check.partition("::")
            require(filename in sources and name, f"{scenario} unknown test file or missing name")
            if filename not in observed:
                observed[filename] = declarations(sources[filename])
            require(observed[filename][name] == 1, f"{scenario} missing or ambiguous test {check}")
            if re.search(rf"(?<![A-Za-z0-9]){scenario}(?![A-Za-z0-9])", name) or name == LEGACY.get(scenario):
                direct = True
            checks.add(check)
        require(direct, f"{scenario} no directly related test")
    return {"requirements": len(priorities), "priorities": PRIORITIES, "scenarios": len(tags),
            "links": links, "declaredTests": len(checks), "coverage": dict(counts),
            "liveHolds": LIVE_HOLDS, "scope": "synthetic declarations only"}


if __name__ == "__main__":
    try:
        print(json.dumps(validate(), sort_keys=True))
    except (ValueError, OSError) as exc:
        sys.exit(f"T25 matrix error. {exc}")
