"""T27 · Recompute H16 using the reviewed, fictional Phase 4 attempts."""
import hashlib
import importlib.util
import json
from pathlib import Path

PHASE4 = Path(__file__).resolve().parent.parent / "phase-4"

# An edited attempt can leave the medians and the whole scorecard unchanged.
# Review drift in the original attempts, the scoring rules and the result.
FROZEN = {
    "rehearsal.json": "c2d80127f373795d4b0edade214a40c8e987500f31eb2df203e50ea116542141",
    "scorecard.py": "b0885e55014edac20d889bf561c8817b333bf05f26f786d03f993a2780c47610",
    "scorecard.expected.json": "f8149c24b62391a951e19e534b81949fb8de78c84d7619566e8e857d14928988",
}


def _frozen(name):
    path = PHASE4 / name
    if path.resolve() != path or not path.is_file():
        raise ValueError("Missing or redirected pilot input.")
    content = path.read_bytes().replace(b"\r\n", b"\n")
    if hashlib.sha256(content).hexdigest() != FROZEN[name]:
        raise ValueError("Changed pilot input.")
    return content.decode("utf-8")


def _scorecard():
    # Load by checkout location without modifying the caller's import path.
    _frozen("scorecard.py")
    spec = importlib.util.spec_from_file_location("phase4_scorecard", PHASE4 / "scorecard.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def review() -> dict:
    try:
        scoring = _scorecard()
        result = scoring.score(scoring.load(_frozen("rehearsal.json")))
        if (type(result) is not dict or result.get("mode") != "synthetic"
                or result.get("expansion_allowed") is not False
                or result.get("decision") != "hold_synthetic_only"
                or json.dumps(result, indent=2) + "\n" != _frozen("scorecard.expected.json")):
            raise ValueError("Unexpected rehearsal result.")
        return result
    except (OSError, ValueError, RecursionError):
        raise ValueError("Unable to verify the frozen H16 rehearsal. Keep expansion on hold.") from None


if __name__ == "__main__":
    try:
        print(json.dumps(review(), indent=2))
    except ValueError as error:
        raise SystemExit(str(error)) from None
