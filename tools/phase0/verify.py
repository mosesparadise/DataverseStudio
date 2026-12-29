"""Rebuild the frozen v4 distribution and exercise only synthetic test paths."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile

TOOLS = Path(__file__).resolve().parent
ROOT = TOOLS.parents[1]
SPEC = Path("specs/001-trace-explorer")
REFERENCE = ROOT / SPEC / "phase-0/reference.json"
HTML = "v4/Dataverse-Studio-v4.html"
ENGINE = "v4/src/engine.js"


def digest(content):
    return hashlib.sha256(content).hexdigest()


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def stage(root, target, archive, report):
    """Allowlist the reference inputs. Never extract or execute an archive."""
    manifest = json.loads(REFERENCE.read_text(encoding="utf-8"))
    files = manifest["files"]
    require(len(files) == 33 and HTML in files and ENGINE in files, "Incomplete manifest")
    if archive:
        sha = digest(archive.read_bytes())
        require(sha == manifest["archiveSha256"], "Original ZIP digest mismatch")
        with zipfile.ZipFile(archive) as package:
            expected = {manifest["reference"] + "/" + name.removeprefix("v4/"): sha256
                        for name, sha256 in files.items()}
            require(sorted(package.namelist()) == sorted(expected), "Original ZIP inventory mismatch")
            for member, sha256 in expected.items():
                require(digest(package.read(member)) == sha256, f"ZIP mismatch in {member}")
        report["archiveSha256"] = sha
    for name, sha256 in files.items():
        require((name.startswith("v4/") or name == "LICENSE") and ".." not in Path(name).parts,
                f"Unexpected reference path {name}")
        content = (root / name).read_bytes()
        require(digest(content) == sha256, f"Reference mismatch in {name}")
        if name != HTML:
            dest = target / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(content)
    original = root / "prototype/engine.js"
    if original.exists():
        require(digest(original.read_bytes()) == files[ENGINE], "Earlier engine differs from v4")
    report.update(verifiedFiles=len(files), engineSha256=files[ENGINE],
                  earlierEngineCompared=original.exists(), expectedHtmlSha256=files[HTML])
    return files[HTML]


def isolated_env(work, chromium):
    # No STUDIO_*, browser profile, user registry settings, tokens or NODE_PATH.
    home = work / "home"
    home.mkdir()
    env = {key: os.environ[key] for key in ("PATH", "LANG", "SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS")
           if key in os.environ}
    env.update(HOME=str(home), TZ="UTC", NO_COLOR="1", CI="true",
               CHROMIUM_PATH=chromium, CHROMIUM_EXECUTABLE_PATH=chromium,
               npm_config_fetch_retries="1", npm_config_audit="false", npm_config_fund="false")
    return env


def verify(args, report):
    with tempfile.TemporaryDirectory(prefix="studio-v4-") as tmp:
        work = Path(tmp)
        expected = stage(ROOT, work, args.archive, report)
        v4 = work / "v4"
        server = v4 / "server"
        browser = args.chromium or shutil.which("chromium") or shutil.which("google-chrome")
        if not browser:
            from playwright.sync_api import sync_playwright
            with sync_playwright() as driver:
                browser = driver.chromium.executable_path
        require(Path(browser).is_file(), "Install Chromium or provide --chromium PATH")
        browser = str(Path(browser).absolute())
        env = isolated_env(work, browser)
        py = [sys.executable, "-I", "-B"]

        def run(name, command, cwd=work, pattern=None, expected_count=None):
            print(f"Running {name}", flush=True)
            step = {"name": name, "log": f"{name}.txt", "passed": False}
            report["steps"].append(step)
            step_env = env.copy()
            if command[:2] == ["npm", "ci"]:
                # Restricted workspaces may require the platform proxy for package downloads.
                step_env.update({key: value for key, value in os.environ.items()
                                 if key.lower() in {"http_proxy", "https_proxy", "no_proxy"}})
            try:
                result = subprocess.run(command, cwd=cwd, env=step_env, stdout=subprocess.PIPE,
                                        stderr=subprocess.STDOUT, timeout=180)
                code, output = result.returncode, result.stdout
            except subprocess.TimeoutExpired as exc:
                code, output = -1, (exc.stdout or b"") + b"\nTimeout after 180 seconds\n"
            clean = output.decode("utf-8", errors="replace").replace(tmp, "<clean>").replace(str(ROOT), "<repo>")
            for key in step_env.keys() - env.keys():
                if step_env[key]:
                    clean = clean.replace(step_env[key], "<proxy>")
            (args.out / step["log"]).write_text(clean, encoding="utf-8")
            step["exitCode"] = code
            require(code == 0, f"{name} failed ({code}). See {step['log']}")
            if pattern:
                counts = re.findall(pattern, clean, re.M)
                require(counts == [str(expected_count)],
                        f"{name} expected {expected_count}, found {counts}. See {step['log']}")
                if "--test-reporter=tap" in command:
                    require(f"# tests {expected_count}" in clean and
                            not re.search(r"^# (?:skipped|todo|cancelled|fail) [1-9]", clean, re.M),
                            f"{name} had incomplete tests. See {step['log']}")
                step["count"] = expected_count
            step["passed"] = True
            return clean.strip()

        for file in ("package.json", "package-lock.json"):
            shutil.copyfile(TOOLS / file, work / file)
        report["versions"] = {
            "python": sys.version.split()[0],
            "node": run("node-version", ["node", "--version"]),
            "npm": run("npm-version", ["npm", "--version"]),
            "chromium": run("chromium-version", [browser, "--version"]),
            "pythonPackages": run("python-packages", py + ["-c",
                "from importlib.metadata import version\nfor p in ('playwright','jsonschema'): print(p,version(p))"])
        }
        run("build", ["node", "build.mjs"], v4)
        rebuilt = (work / HTML).read_bytes()
        report["rebuiltHtmlSha256"] = digest(rebuilt)
        with (args.out / "build.txt").open("a", encoding="utf-8") as log:
            log.write(f"Expected SHA-256 {expected}\nRebuilt SHA-256  {digest(rebuilt)}\n")
        require(digest(rebuilt) == expected and rebuilt == (ROOT / HTML).read_bytes(),
                "Rebuilt HTML differs from the distributed reference")
        node_pass = r"^(?:#|ℹ) pass (\d+)\s*$"
        run("client", ["node", "--test", "--test-reporter=tap", "tests/*.js"], v4, node_pass, 25)
        run("offline", py + ["tests/offline-ui.py"], v4, r"^Ran (\d+) tests in ", 7)
        install = ["npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund"]
        run("install-server", install, server)
        run("adapter", ["npm", "test", "--", "--test-reporter=tap"], server, node_pass, 15)
        run("install-harness", install + ["--include=dev"])
        report["versions"]["nodePlaywright"] = run("node-playwright", [
            "node", "-p", "require('playwright/package.json').version"])
        run("walkthrough", ["npm", "run", "smoke"], server,
            r"^(\d+) simulated Dataverse reads\. All browser checks passed\.", 66)

        # Keep spec tests separate from the unchanged application test count.
        inputs = [SPEC / name for name in (
            "phase-0/requirements.md", "backlog.csv", "contracts/hosted-v1.openapi.json",
            "fixtures/contract.json", "fixtures/rows.json")]
        report["reviewInputSha256"] = {str(path): digest((ROOT / path).read_bytes()) for path in inputs}
        run("fixtures", ["node", "--test", "--test-reporter=tap",
                         str(SPEC / "fixtures/*.test.js")], ROOT, node_pass, 18)
        run("contract", py + [str(SPEC / "contracts/validate_contract.py")], ROOT)
        run("traceability", py + [str(SPEC / "check_traceability.py")], ROOT)
        run("traceability-tests", py + [str(SPEC / "test_traceability.py"), "-v"], ROOT)
        run("isolation-tests", py + ["-m", "unittest", "discover", "-s", "tools/phase0", "-v"], ROOT,
            r"^Ran (\d+) tests in ", 4)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, help="Also verify the original v4 ZIP and all entries")
    parser.add_argument("--out", type=Path, default=ROOT / "artifacts/phase0")
    parser.add_argument("--chromium", help="Chromium executable shared by both browser suites")
    args = parser.parse_args()
    args.out.mkdir(exist_ok=True, parents=True)
    report = {"startedUtc": datetime.now(timezone.utc).isoformat(), "passed": False,
              "reference": "Dataverse Studio v4", "liveDataverse": False,
              "archiveRequested": bool(args.archive), "steps": []}
    try:
        verify(args, report)
        report["passed"] = True
        print("v4 reference, simulation, contract, fixtures and traceability passed.")
    except (OSError, ValueError, KeyError, ImportError, zipfile.BadZipFile) as exc:
        report["error"] = str(exc)
        print(exc, file=sys.stderr)
    finally:
        report["finishedUtc"] = datetime.now(timezone.utc).isoformat()
        (args.out / "results.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
