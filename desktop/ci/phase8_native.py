"""Run the pinned sample walkthrough on this attempt's unarchived Windows packages."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

import phase7
import windows


def _tool(name):
    path = shutil.which(name)
    if not path or not Path(path).is_absolute():
        raise FileNotFoundError(f"Missing Windows CI tool: {name}")
    return Path(path)


def run(root, apps, revision, run_id):
    if (sys.platform != "win32" or os.environ.get("GITHUB_ACTIONS") != "true" or
            os.environ.get("STUDIO_TEST_RUNNER") != "github-hosted"):
        raise RuntimeError("Native rehearsal requires GitHub-hosted Windows CI")
    if set(apps) != {"wpf", "avalonia", "electron"} or apps != windows.APPS:
        raise ValueError("Expected all three Windows packages at their build locations")

    # Reuse the reviewed UI tests and sample data, never the historical binaries or run ID.
    sources = phase7.verify_sources()["sources"]
    fixtures = {Path(name).name: digest for name, digest in sources.items() if name.endswith(".json")}
    root = root.resolve(strict=True)
    paths = {}
    for host, (folder, exe, engine, _) in apps.items():
        app = root / "apps" / folder
        executable = app / exe
        if executable.resolve(strict=True) != executable:
            raise ValueError(f"Unexpected linked {host} application")
        windows.check_executable(executable)
        for name, digest in fixtures.items():
            if phase7.stable_hash(app / engine / "Fixtures" / name) != digest:
                raise ValueError(f"Changed {host} synthetic fixture: {name}")
        paths[host] = str(executable)

    pwsh, node = _tool("pwsh.exe"), _tool("node.exe")
    native = root / "phase8" / "native"
    native.mkdir(parents=True)
    (native / "matched.json").write_text(json.dumps({
        "revision": revision, "run": run_id, "apps": paths
    }), encoding="utf-8")
    # The existing UI Automation helpers resolve their own scripts from the repository root.
    subprocess.run([pwsh, "-NoProfile", "-NonInteractive", "-File", phase7.REPO / "desktop/ci/phase8-webview.ps1"],
                   cwd=phase7.REPO, check=True)
    subprocess.run([node, phase7.REPO / "hosted/client/phase7-windows.mjs", native],
                   cwd=phase7.REPO, check=True)
