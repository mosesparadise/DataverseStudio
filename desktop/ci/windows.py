"""Build or archive a matched set of self-contained Windows desktop applications."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import zipfile

# Keep the folder names and engine locations used by the desktop walkthrough.
APPS = {
    "wpf": ("DataverseStudio-Windows", "Studio.Windows.exe", "engine", "WebView2Loader.dll"),
    "electron": ("DataverseStudio-win32-x64", "DataverseStudio.exe", "resources/engine", "resources/app.asar"),
    "avalonia": ("DataverseStudio-Avalonia-win-x64", "Studio.Avalonia.exe", "engine", "WebView2Loader.dll"),
}
GUIDES = ("README.md", "START-HERE.md", "PUBLISHER-SETUP.md", "register-studio.sh")


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def check_executable(path):
    with path.open("rb") as stream:
        if stream.read(2) != b"MZ":
            raise ValueError(f"Not a Windows executable: {path}")
        stream.seek(60)
        stream.seek(struct.unpack("<I", stream.read(4))[0])
        if stream.read(6) != b"PE\0\0\x64\x86":
            raise ValueError(f"Expected a Windows x64 executable: {path}")


def inspect_apps(root):
    apps = root / "apps"
    if {p.name for p in apps.iterdir()} != {app[0] for app in APPS.values()}:
        raise ValueError("Expected exactly the three desktop editions")
    manifest = {}
    engine_files = None
    for folder, exe, engine, marker in APPS.values():
        app = apps / folder
        if app.is_symlink() or app.is_junction():
            raise ValueError("Linked application folder")
        files = {}
        for path in sorted(app.rglob("*")):
            name = path.relative_to(app).as_posix()
            if path.is_symlink() or path.is_junction():
                raise ValueError(f"Unexpected link: {name}")
            if path.is_dir():
                continue
            if (path.name.startswith(".") or path.suffix.lower() in
                    {".pdb", ".env", ".pem", ".key", ".pfx", ".p12", ".snk", ".user"} or
                    (path.suffix.lower() == ".clientid" and name != f"{engine}/Studio.Desktop.clientid")):
                raise ValueError(f"Unexpected file: {name}")
            files[name] = digest(path)
        for item in (exe, marker, "ThirdParty/NOTICES.txt", "STUDIO-LICENSE.txt", *GUIDES,
                     f"{engine}/Studio.Engine.exe", f"{engine}/Studio.Identity.dll",
                     f"{engine}/Studio.Engine.dll", f"{engine}/client/index.html"):
            if item not in files or not (app / item).stat().st_size:
                raise ValueError(f"Missing or empty file: {folder}/{item}")
        check_executable(app / exe)
        # Without an OS-aware manifest Windows rejects the layered WebView2
        # child window before the first page can be displayed.
        if exe == "Studio.Avalonia.exe" and b"{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}" not in (app / exe).read_bytes().lower():
            raise ValueError("Missing Avalonia supportedOS manifest")
        check_executable(app / engine / "Studio.Engine.exe")
        shared = {key.removeprefix(engine + "/"): value for key, value in files.items()
                  if key.startswith(engine + "/")}
        for module in ("index", "DesktopLogin", "DesktopPicker", "analysis.worker"):
            if not any(key.startswith(f"client/assets/{module}-") and key.endswith(".js") for key in shared):
                raise ValueError(f"Missing desktop client module: {module}")
        if engine_files is not None and engine_files != shared:
            raise ValueError(f"Desktop engine or client differs in {folder}")
        engine_files = shared
        manifest[folder] = files
    return manifest


def build(root):
    root.mkdir(parents=True, exist_ok=False)
    (root / "apps").mkdir()
    registration = os.environ.get("STUDIO_DESKTOP_CLIENT_ID", "")
    extra = []
    if registration:
        # build.mjs validates this public application ID before copying it.
        config = root / "Studio.Desktop.clientid"
        config.write_text(registration, encoding="ascii")
        extra = [config]
    else:
        print("No publisher ID supplied. Offline samples and advanced sign-in remain available.")
    # build.mjs writes a shared Vite directory, so run the hosts sequentially.
    for host, (folder, _, engine, _) in APPS.items():
        subprocess.run(["node", "desktop/build.mjs", host, "win-x64", root / host, *extra], check=True)
        app = root / "apps" / folder
        (root / host / folder).rename(app)
        for guide in GUIDES:
            shutil.copyfile(Path("desktop") / guide, app / guide)
        subprocess.run([sys.executable, "desktop/ci/notices.py", host, app], check=True)
        config = app / engine / "Studio.Desktop.clientid"
        if (config.read_text(encoding="ascii").strip() if config.exists() else "") != registration:
            raise ValueError("Unexpected publisher configuration")
        if sys.platform == "win32":
            subprocess.run(["node", "desktop/engine-check.mjs", app / engine], check=True)
            subprocess.run(["node", "desktop/ci/publisher-check.mjs", app / engine], check=True)
    (root / "inputs.json").write_text(json.dumps(inspect_apps(root)), encoding="utf-8")


def package(root, suffix=""):
    expected = json.loads((root / "inputs.json").read_text(encoding="utf-8"))
    if expected != inspect_apps(root):
        raise ValueError("Package inputs changed after the build")
    out = root / "dist"
    out.mkdir()
    sums = []
    for host, (folder, *_) in APPS.items():
        archive = out / f"DataverseStudio-{host}-win-x64{suffix}.zip"
        files = expected[folder]
        with zipfile.ZipFile(archive, "x", zipfile.ZIP_DEFLATED, compresslevel=4) as z:
            for name in files:
                z.write(root / "apps" / folder / name, f"{folder}/{name}")
        with zipfile.ZipFile(archive) as z:
            if z.namelist() != [f"{folder}/{name}" for name in files]:
                raise ValueError(f"Unexpected contents: {archive}")
            for name, checksum in files.items():
                with z.open(f"{folder}/{name}") as stream:
                    if hashlib.file_digest(stream, "sha256").hexdigest() != checksum:
                        raise ValueError(f"ZIP verification failed: {name}")
        sums.append(f"{digest(archive)}  {archive.name}\n")
    (out / f"SHA256SUMS{suffix}.txt").write_text("".join(sums), encoding="ascii", newline="\n")
    print("".join(sums), end="")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=["build", "package"])
    parser.add_argument("root", type=Path)
    args = parser.parse_args()
    if args.stage == "build":
        build(args.root.resolve())
    else:
        # Direct uploads use the filename as the artifact ID, even on reruns.
        suffix = ""
        if "GITHUB_RUN_ID" in os.environ:
            suffix = f"-{int(os.environ['GITHUB_RUN_ID'])}-{int(os.environ['GITHUB_RUN_ATTEMPT'])}"
        package(args.root.resolve(), suffix)
