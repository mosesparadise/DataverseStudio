"""Exercise the packaging gate with tiny files, without shipping credentials or test binaries."""
from contextlib import redirect_stdout
import hashlib
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
import zipfile

import windows


class PackageTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.apps = self.root / "apps"
        self.wpf = self.apps / "DataverseStudio-Windows"
        pe_header = b"MZ".ljust(60, b"\0") + (64).to_bytes(4, "little") + b"PE\0\0\x64\x86"
        for folder, exe, engine, marker in windows.APPS.values():
            app = self.apps / folder
            for name in [exe, marker, "ThirdParty/NOTICES.txt", "STUDIO-LICENSE.txt", *windows.GUIDES,
                         f"{engine}/Studio.Engine.exe", f"{engine}/Studio.Identity.dll",
                         f"{engine}/Studio.Engine.dll", f"{engine}/client/index.html",
                         *(f"{engine}/client/assets/{part}-hash.js"
                           for part in ("index", "DesktopLogin", "DesktopPicker", "analysis.worker"))]:
                path = app / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(pe_header if name.endswith(".exe") else b"fixture")
                if name == "Studio.Avalonia.exe":
                    path.write_bytes(pe_header + b'<supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/>')
        (self.root / "inputs.json").write_text(json.dumps(windows.inspect_apps(self.root)), encoding="utf-8")

    def test_zip_roots_and_checksums(self):
        with redirect_stdout(io.StringIO()):
            windows.package(self.root, "-98-2")
        dist = self.root / "dist"
        lines = (dist / "SHA256SUMS-98-2.txt").read_text().splitlines()
        # ADR-07 requires owner approval to withdraw any supported edition.
        self.assertEqual({p.name for p in dist.glob("*.zip")}, {
            "DataverseStudio-wpf-win-x64-98-2.zip",
            "DataverseStudio-avalonia-win-x64-98-2.zip",
            "DataverseStudio-electron-win-x64-98-2.zip",
        })
        self.assertEqual(len(lines), 3)
        for host, (folder, exe, engine, _) in windows.APPS.items():
            path = dist / f"DataverseStudio-{host}-win-x64-98-2.zip"
            self.assertIn(f"{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}", lines)
            with zipfile.ZipFile(path) as z:
                self.assertIn(f"{folder}/{exe}", z.namelist())
                self.assertIn(f"{folder}/{engine}/Studio.Engine.exe", z.namelist())
                self.assertTrue(all(name.startswith(folder + "/") for name in z.namelist()))

    def test_reject_missing_runtime(self):
        (self.wpf / "WebView2Loader.dll").unlink()
        with self.assertRaisesRegex(ValueError, "Missing or empty"):
            windows.inspect_apps(self.root)

    def test_reject_mismatched_engines(self):
        (self.wpf / "engine/Studio.Identity.dll").write_bytes(b"other")
        with self.assertRaisesRegex(ValueError, "differs"):
            windows.inspect_apps(self.root)

    def test_reject_unexpected_configuration(self):
        for name in (".env", "key.pfx", "other.clientid"):
            with self.subTest(name=name):
                path = self.wpf / name
                path.write_bytes(b"fixture")
                with self.assertRaisesRegex(ValueError, "Unexpected file"):
                    windows.inspect_apps(self.root)
                path.unlink()

    def test_reject_change_between_scan_and_archive(self):
        (self.wpf / "README.md").write_text("modified")
        with self.assertRaisesRegex(ValueError, "inputs changed"):
            windows.package(self.root)
        self.assertFalse((self.root / "dist").exists())

    def test_reject_missing_avalonia_manifest(self):
        exe = self.apps / windows.APPS["avalonia"][0] / "Studio.Avalonia.exe"
        exe.write_bytes(exe.read_bytes().split(b"<supportedOS")[0])
        with self.assertRaisesRegex(ValueError, "supportedOS"):
            windows.inspect_apps(self.root)

    def test_reject_wrong_architecture(self):
        (self.wpf / "Studio.Windows.exe").write_bytes(b"MZ".ljust(64, b"\0"))
        with self.assertRaisesRegex(ValueError, "x64"):
            windows.inspect_apps(self.root)
