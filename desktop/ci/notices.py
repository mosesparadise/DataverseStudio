"""Collect redistribution notices from the published Windows app and its locked dependencies."""
import argparse
import json
import os
from pathlib import Path
import shutil

CLIENT = Path("hosted/client")
NUGET = Path(os.environ.get("NUGET_PACKAGES", Path.home() / ".nuget/packages"))
LICENSES = Path(__file__).parent / "licenses"

# These packages declare MIT but omit the license text from their distributions.
MIT_OWNERS = {
    "Microsoft.Identity.Client": "Microsoft Corporation",
    "Microsoft.IdentityModel.Abstractions": "Microsoft Corporation",
    "@fluentui/react-icons": "Microsoft Corporation",
    "embla-carousel": "David Jerleke",
    "embla-carousel-autoplay": "David Jerleke",
    "embla-carousel-fade": "David Jerleke",
}


def read(path):
    return path.read_text(encoding="utf-8-sig").strip()


def notice(name, version, folder):
    files = sorted(p for p in folder.iterdir() if p.is_file() and
                   p.name.lower().startswith(("license", "licence", "copying", "notice", "third-party-notices")))
    if files:
        return "\n\n".join(read(p) for p in files)
    if name in MIT_OWNERS:
        terms = read(Path("LICENSE")).split("Permission is hereby granted,", 1)[1]
        return f"MIT License\n\nCopyright (c) {MIT_OWNERS[name]}\n\nPermission is hereby granted,{terms}"
    # Only use the vendored upstream texts for the reviewed package versions.
    if (name == "Avalonia" or name.startswith("Avalonia.")) and version == "11.3.24":
        return read(LICENSES / "Avalonia-LICENSE.txt") + "\n\n" + read(LICENSES / "Avalonia-NOTICE.md")
    if (name, version) == ("MicroCom.Runtime", "0.11.0"):
        return read(LICENSES / "MicroCom.Runtime-LICENSE.txt")
    if (name, version) == ("Tmds.DBus.Protocol", "0.21.3"):
        return read(LICENSES / "Tmds.DBus.Protocol-COPYING.txt")
    raise ValueError(f"Review missing license for {name} {version}")


def dependencies(host, app):
    engine = app / "resources/engine" if host == "electron" else app / "engine"
    manifests = [engine / "Studio.Engine.deps.json"]
    if host == "electron":
        # Electron Packager includes Chromium notices and Electron's own license.
        for item in ("LICENSE", "LICENSES.chromium.html"):
            if not (app / item).is_file():
                raise FileNotFoundError(app / item)
    else:
        manifests.append(app / ("Studio.Windows.deps.json" if host == "wpf" else "Studio.Avalonia.deps.json"))

    # Resolve actual shipped runtime versions, including SDK servicing updates.
    for manifest in manifests:
        for key, meta in json.loads(read(manifest))["libraries"].items():
            name, version = key.removeprefix("runtimepack.").split("/")
            if name == "Microsoft.Web.WebView2.Core":  # Avalonia uses a manual assembly reference.
                name = "Microsoft.Web.WebView2"
            elif meta["type"] not in ("runtimepack", "package"):
                continue
            yield name, version, NUGET / name.lower() / version.lower()

    for path, item in json.loads(read(CLIENT / "package-lock.json"))["packages"].items():
        if path and not item.get("dev"):
            yield path.split("node_modules/")[-1], item["version"], CLIENT / path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("host", choices=("wpf", "electron", "avalonia"))
    parser.add_argument("app", type=Path)
    args = parser.parse_args()
    groups = {}
    for name, version, directory in sorted(set(dependencies(args.host, args.app))):
        text = notice(name, version, directory)
        groups.setdefault(text, []).append(f"{name} {version}")
    output = args.app / "ThirdParty"
    output.mkdir(exist_ok=True)
    combined = "\n\n".join("=== " + ", ".join(names) + " ===\n" + text for text, names in groups.items())
    (output / "NOTICES.txt").write_text(combined + "\n", encoding="utf-8")
    shutil.copyfile("LICENSE", args.app / "STUDIO-LICENSE.txt")


if __name__ == "__main__":
    main()
