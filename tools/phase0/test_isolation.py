"""Adverse controls for the reference verifier. Uses disposable local inputs only."""
import json
import os
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest.mock import patch

import verify


class IsolationTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.source = Path(temp.name) / "source"
        self.target = Path(temp.name) / "copy"
        for name in json.loads(verify.REFERENCE.read_text())["files"]:
            (self.source / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(verify.ROOT / name, self.source / name)

    def test_clean_copy_has_no_html_or_local_settings(self):
        for path in ("v4/server/environments.local.json", "v4/server/.env", "v4/server/node_modules/test"):
            extra = self.source / path
            extra.parent.mkdir(parents=True, exist_ok=True)
            extra.write_text("excluded test value")
        report = {}
        verify.stage(self.source, self.target, None, report)
        self.assertEqual(report["verifiedFiles"], 33)
        self.assertFalse((self.target / verify.HTML).exists())
        self.assertEqual(sum(path.is_file() for path in self.target.rglob("*")), 32)

    def test_changed_engine_stops_before_build(self):
        (self.source / verify.ENGINE).write_text("changed test input")
        with self.assertRaisesRegex(ValueError, "Reference mismatch in v4/src/engine.js"):
            verify.stage(self.source, self.target, None, {})

    def test_wrong_archive_is_rejected(self):
        bad = self.source / "bad.zip"
        bad.write_bytes(b"invalid zip")
        with self.assertRaisesRegex(ValueError, "ZIP digest mismatch"):
            verify.stage(self.source, self.target, bad, {})

    def test_child_does_not_inherit_live_or_browser_settings(self):
        exclude = ["STUDIO_HTML", "STUDIO_CLIENT_SECRET", "STUDIO_CONFIG", "NODE_PATH",
                   "NODE_OPTIONS", "NPM_TOKEN", "AZURE_CLIENT_SECRET", "PYTHONPATH", "GITHUB_TOKEN"]
        with patch.dict(os.environ, {name: "excluded" for name in exclude}):
            child = verify.isolated_env(self.source, "/test/chromium")
        self.assertTrue(set(exclude).isdisjoint(child))
        self.assertEqual(child["HOME"], str(self.source / "home"))
        self.assertEqual(child["CHROMIUM_PATH"], child["CHROMIUM_EXECUTABLE_PATH"])
