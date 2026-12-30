"""Build the T28 internal, synthetic HOLD packet. Never authorizes release."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess

import candidate
import dashboard
import defects
import matrix
import rollback
import rollout
import schedule

HERE = candidate.HERE
REPO = "https://github.com/mosesparadise/DataverseStudio"
OWNERS = ("Product", "Security", "Environment", "Operations")
DOCUMENTS = ("README.md", "runbook.md", "release-notes.md", "t25.md", "t26.md", "t27.md")
RECORDS = ("decision.json", "candidate.json", "schedule.json", "matrix.json", "defects.json", "cycles.json")


def validate(decision, manifest):
    """The rehearsal has exactly one permitted scope and disposition."""
    expected = {
        "scope": "synthetic", "gate": "G6", "decision": "hold",
        "candidate": manifest["fingerprint"], "owner": "Service owner", "rollbackContact": "Operations",
        "gates": defects.GATES, "expansion_allowed": False, "enabledDirectories": [],
        "directoryReview": [{"alias": "fixture-directory", "profiles": sorted(rollout.profiles()),
                             "consent": "pending", "isolation": "pending", "connectionVerification": "pending"}],
        "signatures": dict.fromkeys(OWNERS), "liveReviewDate": None,
        "liveResponders": [], "livePostReleaseReview": None, "approvedPredecessor": None,
        "fallback": "stop-service", "blockers": "defects.json", "supportExercise": "schedule.json",
        "runbook": "runbook.md", "releaseNotes": "release-notes.md",
    }
    if (decision != expected or decision["expansion_allowed"] is not False
            or manifest["previousApprovedRelease"] is not None or manifest["fallback"] != "stop-service"):
        raise ValueError("A synthetic rehearsal must remain on hold with all live decisions pending")


def checkout():
    def git(*args):
        return subprocess.check_output(["git", *args], cwd=candidate.ROOT, text=True).strip()

    if git("status", "--porcelain", "--untracked-files=all"):
        raise ValueError("Use a clean checkout for release evidence")
    return git("rev-parse", "HEAD")


def encode(value):
    return (json.dumps(value, indent=2, ensure_ascii=False, allow_nan=False) + "\n").encode()


def document(name, checkout):
    # Keep links between bundled files local and pin other references to the reviewed tree.
    def link(match):
        path, fragment = match.groups()
        if path in RECORDS + DOCUMENTS:
            return match[0]
        target = (HERE / path).resolve()
        if not target.is_file():
            raise ValueError(f"Missing reference in {name}")
        return f"]({REPO}/blob/{checkout}/{target.relative_to(candidate.ROOT).as_posix()}{fragment})"

    source = (HERE / name).read_text(encoding="utf-8")
    if not source.strip():
        raise ValueError("Empty internal release document")
    return re.sub(r"\]\((?!https?://)([^#)\s]+)(#[^)]*|)\)", link, source).encode()


def summary(record):
    pilot = record["pilot"]
    review = record["exerciseReview"]
    build = record["checkout"]
    run = record["workflow"]
    execution = (f"[Isolated image check]({REPO}/actions/runs/{run['id']}/attempts/{run['attempt']})"
                 if run else "Local image rehearsal" if record["images"] else "Source review only")
    receipts = ("See [slot](slot.json) and [rollback](rollback.json) for local Docker image IDs and the "
                "seven historical test-host checks." if record["images"] else "No image receipts in this copy.")
    return f"""# Dataverse Studio · G6 HOLD

**Synthetic only.** All five earlier gates remain open. No live directory, user, responder, review date or approval is authorized. Keep the service disabled. There is no approved predecessor.

[Reviewed checkout]({REPO}/commit/{build}) · {execution}

Frozen runtime input fingerprint · `{record['candidate']}`

{receipts} The HTTPS slot checks anonymous behavior. Permitted and denied identity tests use simulated transports.

## Review order

1. Read the [release notes](release-notes.md) and [decision](decision.json). All four signatures remain pending.
2. Review the [candidate](t25.md), [coverage matrix](matrix.json) and [open blockers]({record['blockers']}). The ledger lists {len(record['openItems'])} blockers including the C06 masking decision. Keep the mask in place.
3. Check the [restoration exercise](t26.md) and [on-call runbook](runbook.md). Stop service if no compatible approved image exists.
4. Open [rollout.html](rollout.html) locally. The main drill pauses Harbour and blocks Linden. Compare the [rules](t27.md) and [results](rollout.json).
5. Review the [fictional shifts and agenda](schedule.json). The exercise meeting starts {review['start']}. A real rotation and meeting still require owner confirmation.

## H16 · Fictional handoffs

Studio completed {pilot['studio_completed']}/{pilot['attempts_per_tool']} uncoached. Targets were correct in {pilot['studio_accurate']} and explanations in {pilot['studio_explained']}. Across {pilot['paired']} successful pairs, medians were {pilot['baseline_median_s']} and {pilot['studio_median_s']} seconds. The simulated improvement was {pilot['reduction_percent']:.2f}%. [Full record](release.json) includes every failed attempt and incident.

Verify file integrity from this directory with `sha256sum -c SHA256SUMS`. Compare the archive digest with the trusted workflow artifact before relying on these files. Checksums do not attest owner approval.
""".encode()


def inputs():
    for name in (*DOCUMENTS, *RECORDS):
        path = HERE / name
        if path.resolve() != path or not path.is_file():
            raise ValueError("Missing or redirected release input")
    files = {name: (HERE / name).read_bytes() for name in RECORDS}
    data = {name: json.loads(value, object_pairs_hook=rollout.unique) for name, value in files.items()}
    # Even a single changed counter can invalidate the published review without changing a stop decision.
    if candidate.fingerprint(data["cycles.json"]) != "3e6076d2c12aeb990a3026e3f37e99425a553e48c7bc77e7a3e40c69adda8d59":
        raise ValueError("Changed support exercise requires review")
    return files, data["decision.json"]


def packet(commit, images=None, workflow=None):
    if not re.fullmatch("[0-9a-f]{40}", commit):
        raise ValueError("Require the exact checkout")
    if workflow is not None and (
            not images or len(workflow) != 2 or
            any(not re.fullmatch("[1-9][0-9]{0,19}", value) for value in workflow)):
        raise ValueError("Invalid image workflow reference")
    files, decision = inputs()
    manifest = candidate.verify()
    validate(decision, manifest)
    ledger = defects.load_ledger()
    defects.validate(ledger)
    report = rollout.review()
    duty = schedule.review(report)
    if (report["candidate"] != decision["candidate"] or
            [cycle["decision"] for cycle in report["cycles"]] !=
            ["review", "pause", "blocked", "observe", "stop", "review", "review", "review"]):
        raise ValueError("Changed rehearsal requires a new review")

    files.update({name: document(name, commit) for name in DOCUMENTS})
    files["rollout.json"] = encode(report)
    files["rollout.html"] = dashboard.render(report).encode()
    record = {
        **decision, "checkout": commit, "source": manifest["source"],
        "workflow": dict(zip(("id", "attempt"), workflow, strict=True)) if workflow else None,
        "images": None, "coverage": matrix.validate(), "openItems": [i["id"] for i in ledger["items"]],
        "pilot": report["pilot"], "exerciseReview": duty["review"],
        "cohortDecisions": [{k: cycle[k] for k in ("exercise", "cohort", "decision", "reasons")}
                            for cycle in report["cycles"]],
    }
    if images is not None:
        image, previous, trx = images
        receipt = rollback.evidence(manifest, commit, image, previous, trx)
        files["slot.json"] = encode(candidate.receipt(manifest, commit, image))
        files["rollback.json"] = encode(receipt)
        record["images"] = {"candidate": image, "syntheticPredecessor": previous}
    files["release.json"] = encode(record)
    files["REVIEW.md"] = summary(record)
    files["SHA256SUMS"] = "".join(f"{sha256(files[name]).hexdigest()}  {name}\n"
                                   for name in sorted(files)).encode()
    return files


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, type=Path, help="New directory outside the checkout")
    parser.add_argument("--images", nargs=3, metavar=("IMAGE_ID", "RESTORED_ID", "RESTORED_TRX"))
    parser.add_argument("--workflow", nargs=2, metavar=("RUN_ID", "ATTEMPT"))
    args = parser.parse_args()
    if args.out.resolve().is_relative_to(candidate.ROOT) or args.out.exists():
        parser.error("Use a new directory outside this checkout")
    commit = checkout()
    images = None
    if args.images:
        image, restored, trx = args.images
        images = (image, restored, Path(trx).read_bytes())
    files = packet(commit, images, args.workflow)
    if checkout() != commit:
        raise ValueError("Checkout changed during review")
    args.out.mkdir(mode=0o700)
    for name, data in files.items():
        (args.out / name).write_bytes(data)
    print("Synthetic G6 HOLD packet written for", commit)


if __name__ == "__main__":
    main()
