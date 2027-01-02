"""Negative controls for the synthetic G8 rehearsal."""
from pathlib import Path
import tempfile
import unittest
import xml.etree.ElementTree as ET

import phase8


class ReportTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "report.trx"

    def write(self, names, result="Passed"):
        document = ET.Element("TestRun", xmlns="urn:fixture")
        for name in names:
            ET.SubElement(document, "UnitTestResult", testName=name, outcome=result)
        ET.ElementTree(document).write(self.path)

    def test_requires_each_sandbox_role_pair_and_refresh_cancellation(self):
        expected = phase8.required("Engine")
        roles = {name for name in expected if "Role_matrix" in name}
        self.assertEqual(6, len(roles))
        for alias in ("sales-uat", "service-qa"):
            for role in ("reader", "summary", "denied"):
                self.assertEqual(1, sum(alias in name and f'"{role}"' in name for name in roles))
        self.write(expected)
        self.assertEqual(len(expected), phase8.verify_report(self.path, "Engine"))
        for missing in roles:
            self.write(expected - {missing})
            with self.assertRaises(ValueError):
                phase8.verify_report(self.path, "Engine")

    def test_missing_skipped_failed_or_unrelated_coverage_cannot_pass(self):
        expected = phase8.required("Identity")
        self.assertTrue(any("Refresh" in name for name in expected))
        for names, result in (([], "Passed"), (["Unrelated"], "Passed"), (expected, "NotExecuted"),
                              (expected, "Failed"), (phase8.required("Engine"), "Passed")):
            self.write(names, result)
            with self.assertRaises(ValueError):
                phase8.verify_report(self.path, "Identity")

    def test_receipt_is_per_host_and_cannot_sign_a_live_decision(self):
        actual = {"Engine": len(phase8.required("Engine")), "Identity": len(phase8.required("Identity"))}
        entries = {name: actual.copy() for name in ("wpf", "avalonia", "electron")}
        hashes = {name: "a" * 64 for name in entries}
        result = phase8.receipt(entries, hashes, "c" * 40, "123-1")
        self.assertEqual("synthetic", result["scope"])
        self.assertEqual("open", result["g8"])
        self.assertFalse(result["liveVerified"])
        self.assertEqual(3, len(result["hosts"]))
        entries["wpf"]["Engine"] += 1
        with self.assertRaises(ValueError):
            phase8.receipt(entries, hashes, "c" * 40, "123-1")
        del entries["wpf"]
        with self.assertRaises(ValueError):
            phase8.receipt(entries, hashes, "c" * 40, "123-1")
