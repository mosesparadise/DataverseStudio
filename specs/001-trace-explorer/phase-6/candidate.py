"""Verify the frozen runtime inputs and produce an isolated image smoke receipt."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
BASE = "5a365c3d0d317bd71a8793ed89f855c4613a424c"
FLAGS = ("TRACE_READS", "SAVED_VIEWS", "TRACE_LINKS", "BOOKMARKS", "ANALYTICS")
FILES = {
    "client": [
        "hosted/client/" + name for name in (
            "src/*", "package.json", "package-lock.json", "index.html", "vite.config.ts", "tsconfig.json")
    ],
    "service": ["hosted/Directory.Build.props", *(
        f"hosted/Studio.{project}/{pattern}" for project in ("Catalog", "Web")
        for pattern in ("*.cs", "*.csproj", "packages.lock.json"))],
    "contract": ["specs/001-trace-explorer/contracts/hosted-v1.openapi.json"],
    "deployment": ["Dockerfile", ".dockerignore", "deploy/vps/compose.yaml", "deploy/vps/settings.env.example",
                   "deploy/vps/Caddyfile", "deploy/vps/issuer.caddy", "deploy/vps/alerts.py"],
}


def fingerprint(value):
    data = json.dumps(value, sort_keys=True, separators=(",", ":")).encode()
    return hashlib.sha256(data).hexdigest()


def freeze(root=ROOT):
    sections = {}
    for section, patterns in FILES.items():
        inputs = {}
        for pattern in patterns:
            paths = list(root.glob(pattern))
            if not paths or any(p.is_symlink() or not p.is_file() for p in paths):
                raise ValueError(f"Invalid or missing candidate input in {section}")
            for path in paths:
                inputs[path.relative_to(root).as_posix()] = hashlib.sha256(path.read_bytes()).hexdigest()
        sections[section] = {"files": len(inputs), "sha256": fingerprint(inputs)}

    # Never read an operator's settings or process environment.
    template = (root / "deploy/vps/settings.env.example").read_text()
    switches = [line for line in template.splitlines() if line.startswith("STUDIO_ENABLE_")]
    expected = {f"STUDIO_ENABLE_{flag}": "false" for flag in FLAGS}
    if sorted(switches) != sorted(f"{k}={v}" for k, v in expected.items()):
        raise ValueError("Feature defaults have changed")
    return {
        "scope": "synthetic", "source": BASE, "inputs": sections, "defaults": expected,
        "previousApprovedRelease": None, "fallback": "stop-service",
        "continuity": {"session": "invalidate", "cursor": "invalidate", "privateViews": "isolate"},
        "fingerprint": fingerprint(sections)
    }


def verify(root=ROOT):
    manifest = json.loads((root / "specs/001-trace-explorer/phase-6/candidate.json").read_text())
    actual = freeze(root)
    if actual != manifest:
        raise ValueError("Candidate inputs or recovery policy changed. Rebuild and review before use.")
    return actual


def receipt(manifest, commit, image_id):
    if not re.fullmatch(r"[0-9a-f]{40}", commit) or not re.fullmatch(r"sha256:[0-9a-f]{64}", image_id):
        raise ValueError("Require immutable checkout and image IDs")
    return {"scope": "synthetic", "gate": "hold", "candidate": manifest["fingerprint"],
            "checkout": commit, "dockerImageId": image_id, "slot": "isolated"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--image-id", help="Docker image ID observed after a successful slot check")
    args = parser.parse_args()
    manifest = verify()
    if args.image_id:
        def git(*command):
            return subprocess.check_output(["git", *command], cwd=ROOT, text=True).strip()

        if git("status", "--porcelain", "--untracked-files=all"):
            raise ValueError("A clean checkout is required for image evidence")
        print(json.dumps(receipt(manifest, git("rev-parse", "HEAD"), args.image_id), indent=2))
    else:
        print("Verified synthetic runtime inputs", manifest["fingerprint"])


if __name__ == "__main__":
    main()
