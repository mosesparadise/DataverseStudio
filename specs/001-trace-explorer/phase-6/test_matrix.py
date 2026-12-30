"""T25 acceptance coverage must remain checkable without network or live data."""

import json
import unittest
from copy import deepcopy
from unittest.mock import Mock

from matrix import HERE, validate


class AcceptanceMatrix(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.source = (HERE / "matrix.json").read_text(encoding="utf-8")

    def reject(self, document):
        path = Mock()
        path.read_text.return_value = document if isinstance(document, str) else json.dumps(document)
        with self.assertRaises(ValueError):
            validate(path)

    def test_complete_synthetic_scope_with_live_holds(self):
        result = validate()
        self.assertEqual(result["priorities"], {"P0": 11, "P1": 4, "Reference": 1})
        self.assertEqual((result["requirements"], result["scenarios"], result["links"]), (16, 32, 51))
        self.assertEqual(result["liveHolds"], ["G1", "G2", "G3", "G4", "G5"])
        self.assertEqual(result["coverage"], {"synthetic": 25, "partial": 6, "reference": 1})
        self.assertGreaterEqual(result["declaredTests"], 32)
        self.assertEqual(result["scope"], "synthetic declarations only")

    def test_missing_extra_and_duplicate_scenarios(self):
        rows = json.loads(self.source)
        del rows["H13"]
        self.reject(rows)
        rows["H18"] = rows["H17"]
        self.reject(rows)
        self.reject('{"H13": {},' + self.source[1:])

    def test_relabeling_a_reference_gap_as_acceptance_is_invalid(self):
        for scenario, field, replacement in (
            ("H01", "coverage", "synthetic"),
            ("H08", "coverage", "passed"),
            ("C06", "coverage", "synthetic"),
            ("H16", "coverage", "approved"),
            ("A01", "review", " "),
            ("H03", "requirements", ["ENV-01", "INS-01"]),
            ("H10", "approval", True),
        ):
            with self.subTest(scenario=scenario, field=field):
                rows = json.loads(self.source)
                rows[scenario][field] = replacement
                self.reject(rows)

    def test_reference_or_measurement_cannot_be_replaced_by_a_related_unit_test(self):
        for scenario in ("A05", "C06", "H10"):
            with self.subTest(scenario=scenario):
                rows = json.loads(self.source)
                rows[scenario]["tests"].pop(0)
                self.reject(rows)

    def test_deleted_misassigned_or_unsafe_evidence(self):
        baseline = json.loads(self.source)
        checks = baseline["A01"]["tests"]
        for invalid in (
            [], [None], checks * 2, baseline["A02"]["tests"],
            [checks[0].replace("A01_verified", "A01_removed")],
            [checks[0].split("::")[0] + "::A01"],
            [checks[0], "../untrusted.py::test_other"],
            [checks[0], "hosted/client/tests/../../Studio.Web.Tests/ConnectionTests.cs::A01"],
        ):
            with self.subTest(checks=invalid):
                rows = deepcopy(baseline)
                rows["A01"]["tests"] = invalid
                self.reject(rows)


if __name__ == "__main__":
    unittest.main()
