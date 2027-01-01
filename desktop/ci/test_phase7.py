"""The comparison must never run a missing or mixed set of applications."""
import io
import json
from contextlib import redirect_stdout
import unittest

import phase7
import test_windows
import windows


class ComparisonTests(unittest.TestCase):
    setUp = test_windows.PackageTests.setUp

    def setUpArchives(self):
        with redirect_stdout(io.StringIO()):
            windows.package(self.root, "-98-2")
        self.manifest = {host: windows.digest(self.archive(host)) for host in windows.APPS}

    def archive(self, host):
        return self.root / "dist" / f"DataverseStudio-{host}-win-x64-98-2.zip"

    def check(self):
        phase7.check_archives(self.root / "dist", "98-2", self.manifest)

    def test_complete(self):
        self.setUpArchives()
        self.check()

    def test_mixed_bytes(self):
        self.setUpArchives()
        self.archive("electron").write_bytes(self.archive("wpf").read_bytes())
        with self.assertRaisesRegex(ValueError, "electron"):
            self.check()

    def test_foreign_attempt(self):
        self.setUpArchives()
        path = self.archive("avalonia")
        path.rename(path.with_name(path.name.replace("-2.zip", "-3.zip")))
        with self.assertRaisesRegex(ValueError, "set"):
            self.check()

    def test_missing_digest(self):
        self.setUpArchives()
        del self.manifest["wpf"]
        with self.assertRaisesRegex(ValueError, "set"):
            self.check()

    def test_current_scripts_and_samples(self):
        phase7.verify_sources()

    def test_incomplete_references(self):
        path = self.root / "record.json"
        for field in ("sources", "artifacts", "sha256"):
            with self.subTest(field=field):
                record = phase7.verify_sources()
                record[field].clear()
                path.write_text(json.dumps(record))
                with self.assertRaisesRegex(ValueError, "Incomplete|Missing"):
                    phase7.verify_sources(path)

    def test_modified_script(self):
        path = self.root / "record.json"
        record = phase7.verify_sources()
        record["sources"]["desktop/ci/phase7-window.ps1"] = "0" * 64
        path.write_text(json.dumps(record))
        with self.assertRaisesRegex(ValueError, "changed comparison input"):
            phase7.verify_sources(path)
