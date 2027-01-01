"""Pin one Windows comparison set. Never fetch a mutable latest build."""
import argparse
import hashlib
import json
import re
from pathlib import Path
import shutil
import subprocess
import zipfile

import windows

REPO = Path(__file__).resolve().parents[2]
RECORD = REPO / "specs/002-desktop/phase-7/baseline.json"


def stable_hash(path):
    return hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest()


def verify_sources(path=RECORD):
    record = json.loads(path.read_text())
    if (not re.fullmatch(r"[0-9a-f]{40}", record["revision"]) or
            not re.fullmatch(r"[1-9]\d*-[1-9]\d*", record["run"]) or
            record["artifacts"].keys() != windows.APPS.keys() or
            record["sha256"].keys() != windows.APPS.keys() or
            len(set(record["artifacts"].values())) != len(windows.APPS)):
        raise ValueError("Incomplete or ambiguous build reference")
    required = {"desktop/Studio.Engine/Sample.cs", "hosted/Studio.Web.Tests/Preview/SampleDetails.cs",
                "hosted/Studio.Web.Tests/Fixtures/contoso.json", "hosted/Studio.Web.Tests/Fixtures/wingtip.json",
                "tools/preview/extra.json", "hosted/client/phase7-sample.mjs", "hosted/client/phase7-windows.mjs",
                "desktop/ci/phase7-window.ps1", "desktop/ci/phase7-automation.ps1", "desktop/ci/phase7-lifecycle.ps1",
                "hosted/client/phase7-boundary.mjs", "desktop/ci/phase7-input.ps1", "hosted/client/phase7-reader.mjs"}
    if not required.issubset(record["sources"]):
        raise ValueError("Missing comparison input")
    for name, digest in record["sources"].items():
        if stable_hash(REPO / name) != digest:
            raise ValueError(f"Review changed comparison input: {name}")
    return record


def filename(host, run):
    return f"DataverseStudio-{host}-win-x64-{run}.zip"


def check_archives(folder, run, hashes):
    expected = {filename(host, run) for host in windows.APPS}
    if hashes.keys() != windows.APPS.keys() or {p.name for p in folder.glob("*.zip")} != expected:
        raise ValueError("Expected one complete Windows set from the same attempt")
    for host, digest in hashes.items():
        if windows.digest(folder / filename(host, run)) != digest:
            raise ValueError(f"Unexpected {host} ZIP digest")


def prepare(root, download):
    record = verify_sources()
    root.mkdir(parents=True, exist_ok=True)
    run = record["run"]
    if download:
        for host, asset in record["artifacts"].items():
            with (root / filename(host, run)).open("xb") as out:
                subprocess.run(["gh", "api", f"repos/mosesparadise/DataverseStudio/actions/artifacts/{int(asset)}/zip"],
                               stdout=out, check=True)
            # The download endpoint may wrap a direct upload in a transport ZIP.
            path = root / filename(host, run)
            with zipfile.ZipFile(path) as transport:
                if transport.namelist() == [path.name]:
                    inner = path.with_suffix(".payload")
                    with transport.open(path.name) as src, inner.open("xb") as dst:
                        shutil.copyfileobj(src, dst)
                else:
                    continue
            inner.replace(path)
    check_archives(root, run, record["sha256"])
    apps = root / "apps"
    apps.mkdir()
    paths = {}
    for host, (folder, exe, _, _) in windows.APPS.items():
        with zipfile.ZipFile(root / filename(host, run)) as archive:
            archive.extractall(apps)
        paths[host] = str(apps / folder / exe)
    inventory = windows.inspect_apps(root)
    for folder, _, engine, _ in windows.APPS.values():
        for path in record["sources"]:
            if path.endswith(".json"):
                sample = apps / folder / engine / "Fixtures" / Path(path).name
                if stable_hash(sample) != record["sources"][path]:
                    raise ValueError("Unexpected synthetic dataset")
        if f"{engine}/Studio.Desktop.clientid" in inventory[folder]:
            raise ValueError("Use an offline evaluation set")
    manifest = dict(record, apps=paths)
    (root / "matched.json").write_text(json.dumps(manifest), encoding="utf-8")
    print("Verified all three reference archives, shared engine, client and synthetic fixtures.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("--download", action="store_true")
    args = parser.parse_args()
    prepare(args.root.resolve(), args.download)
