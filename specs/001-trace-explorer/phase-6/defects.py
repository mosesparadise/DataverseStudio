"""Check the T25 hold ledger. Success confirms the inventory only, never a release."""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
GATES = {f"G{number}": "open" for number in range(1, 6)}

# Minimum review inventory from the preceding gate packets. A missing record
# needs explicit reconciliation even if a different entry covers the same gate.
REQUIRED = {
    "identity": ("G1", "ENV-01/A01", "evidence"),
    "scope": ("G1", "ENV-02/H02", "evidence"),
    "authorization": ("G1", "SEC-01/H03", "evidence"),
    "retrieval": ("G2", "TRC-01/H06", "evidence"),
    "caller": ("G3", "TRC-02/C05", "evidence"),
    "masked-detail": ("G3", "INS-01/C06", "discrepancy"),
    "performance": ("G4", "NFR-01/H10", "evidence"),
    "accessibility": ("G4", "UX-01/H08", "evidence"),
    "operations": ("G4", "OPS-01/H11", "evidence"),
    "pilot": ("G4", "OPS-01/H16", "evidence"),
    "views": ("G5", "FND-02/H12", "policy"),
    "sharing": ("G5", "INS-02/H13", "policy"),
    "notes": ("G5", "WRK-01/H14", "policy"),
    "report": ("G5", "REP-01/H15", "evidence"),
}
FIELDS = {"id", "kind", "gate", "criterion", "source", "severity", "disposition",
          "owner", "observed", "retest"}


def unique_fields(pairs):
    row = dict(pairs)
    if len(pairs) != len(row):
        raise ValueError("Duplicate field in the T25 ledger")
    return row


def load_ledger() -> dict:
    return json.loads((HERE / "defects.json").read_text(encoding="utf-8"),
                      object_pairs_hook=unique_fields)


def validate(ledger: dict) -> None:
    if not isinstance(ledger, dict) or set(ledger) != {"scope", "decision", "gates", "items"}:
        raise ValueError("Invalid T25 ledger fields")
    if ledger["scope"] != "synthetic" or ledger["decision"] != "hold" or ledger["gates"] != GATES:
        raise ValueError("Synthetic checks cannot clear live gates or authorize release")
    if not isinstance(ledger["items"], list):
        raise ValueError("Expected a list of review items")
    criteria = set()
    for feature in HERE.parent.glob("*.feature"):
        for line in feature.read_text(encoding="utf-8").splitlines():
            if line.lstrip().startswith("@"):
                scenario, *requirements = line.replace("@", "").split()
                criteria.update(f"{req}/{scenario}" for req in requirements)
    seen = set()
    for item in ledger["items"]:
        if (not isinstance(item, dict) or set(item) != FIELDS
                or not all(isinstance(v, str) and v.strip() for v in item.values())):
            raise ValueError("Each T25 item needs complete review and retest details")
        key = item["id"]
        if key in seen or key not in REQUIRED:
            raise ValueError("Duplicate or unreviewed T25 item")
        seen.add(key)
        if (item["criterion"] not in criteria or
                (item["gate"], item["criterion"], item["kind"]) != REQUIRED[key]):
            raise ValueError(f"Incorrect acceptance mapping for {key}")
        if item["severity"] != "blocker" or item["disposition"] != "hold":
            raise ValueError(f"Unresolved T25 item cannot be waived: {key}")
        packet = HERE.parent / ("phase-" + item["gate"][1:])
        source = HERE.parent / item["source"]
        if (source.parent != packet or source.suffix != ".md"
                or source.resolve() != source or not source.is_file()):
            raise ValueError(f"Missing review packet for {key}")
    if missing := REQUIRED.keys() - seen:
        raise ValueError("Missing T25 items: " + ", ".join(sorted(missing)))


if __name__ == "__main__":
    try:
        data = load_ledger()
        validate(data)
    except (OSError, ValueError) as error:
        raise SystemExit(f"T25 defect review failed. {error}") from error
    print(f"T25 ledger verified. {len(data['items'])} blockers remain. G1–G5 open. Release on hold.")
