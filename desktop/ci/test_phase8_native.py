"""Exercise the native rehearsal launcher without running installers or desktop apps."""
import json
import os
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch

import phase7
import phase8_native
import test_windows
import windows


class NativeTests(unittest.TestCase):
    def setUp(self):
        test_windows.PackageTests.setUp(self)
        self.native = self.root / "phase8" / "native"
        self.hosts = dict(windows.APPS)
        sources = phase7.verify_sources()["sources"]
        for folder, _, engine, _ in self.hosts.values():
            fixtures = self.root / "apps" / folder / engine / "Fixtures"
            fixtures.mkdir(exist_ok=True)
            for source in sources:
                if source.endswith(".json"):
                    (fixtures / Path(source).name).write_bytes((phase7.REPO / source).read_bytes())
        self.enterContext(patch.dict(os.environ, GITHUB_ACTIONS="true", STUDIO_TEST_RUNNER="github-hosted"))
        self.enterContext(patch.object(phase8_native.sys, "platform", "win32"))
        self.enterContext(patch.object(phase8_native.shutil, "which", side_effect=lambda name: str(self.root.resolve() / name)))
        self.launch = self.enterContext(patch.object(phase8_native.subprocess, "run"))

    def rehearse(self):
        phase8_native.run(self.root, self.hosts, "e" * 40, "18")

    def test_current_build_uses_all_three_absolute_executables_and_the_pinned_walkthrough(self):
        self.rehearse()
        record = json.loads((self.native / "matched.json").read_text(encoding="utf-8"))
        self.assertEqual(record, {
            "revision": "e" * 40, "run": "18",
            "apps": {host: str(self.root.resolve() / "apps" / folder / exe)
                     for host, (folder, exe, _, _) in windows.APPS.items()},
        })
        self.assertEqual(self.launch.call_count, 2)
        setup, comparison = self.launch.call_args_list
        self.assertEqual(Path(setup.args[0][-1]).name, "phase8-webview.ps1")
        self.assertEqual(Path(comparison.args[0][-2]), phase7.REPO / "hosted/client/phase7-windows.mjs")
        self.assertEqual(Path(comparison.args[0][-1]), self.native.resolve())
        for call in (setup, comparison):
            self.assertTrue(Path(call.args[0][0]).is_absolute())
            self.assertTrue(call.kwargs["check"])
            self.assertEqual(call.kwargs["cwd"], phase7.REPO)

    def test_never_prepares_webview_or_launches_outside_hosted_windows_ci(self):
        for platform, actions, runner in (("linux", "true", "github-hosted"), ("win32", "", "github-hosted"),
                                           ("win32", "true", "self-hosted"), ("win32", "true", "")):
            with self.subTest(platform=platform, actions=actions, runner=runner), \
                    patch.object(phase8_native.sys, "platform", platform), \
                    patch.dict(os.environ, GITHUB_ACTIONS=actions, STUDIO_TEST_RUNNER=runner):
                with self.assertRaises(RuntimeError):
                    self.rehearse()
                self.launch.assert_not_called()
                self.assertFalse(self.native.exists())

    def test_missing_or_substituted_editions_fail_before_launch(self):
        for host in windows.APPS:
            with self.subTest(host=host):
                self.hosts = dict(windows.APPS)
                del self.hosts[host]
                with self.assertRaises(ValueError):
                    self.rehearse()
        self.hosts = dict(windows.APPS, electron=windows.APPS["wpf"])
        with self.assertRaises(ValueError):
            self.rehearse()
        self.launch.assert_not_called()

    def test_missing_or_relative_tools_cannot_start_setup(self):
        for tool in (None, "pwsh.exe"):
            with self.subTest(tool=tool), patch.object(phase8_native.shutil, "which", return_value=tool):
                with self.assertRaises(FileNotFoundError):
                    self.rehearse()
        self.launch.assert_not_called()

    def test_missing_executable_and_changed_fixture_fail_before_launch(self):
        (self.wpf / "engine/Fixtures/contoso.json").write_bytes(b"{}")
        with self.assertRaisesRegex(ValueError, "fixture"):
            self.rehearse()
        (self.wpf / "Studio.Windows.exe").unlink()
        with self.assertRaises(FileNotFoundError):
            self.rehearse()
        self.launch.assert_not_called()

    def test_failed_setup_stops_before_comparison(self):
        self.launch.side_effect = subprocess.CalledProcessError(1, "pwsh")
        with self.assertRaises(subprocess.CalledProcessError):
            self.rehearse()
        self.launch.assert_called_once()

    def test_failed_walkthrough_fails_the_run(self):
        self.launch.side_effect = [None, subprocess.CalledProcessError(1, "node")]
        with self.assertRaises(subprocess.CalledProcessError):
            self.rehearse()

    def test_refuses_to_reuse_a_previous_manifest(self):
        self.native.mkdir(parents=True)
        (self.native / "matched.json").write_text("{}")
        with self.assertRaises(FileExistsError):
            self.rehearse()
        self.launch.assert_not_called()
