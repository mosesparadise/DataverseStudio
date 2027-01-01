"""The comparison must never run a missing or mixed set of applications."""
import io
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
