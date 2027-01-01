"""Safety evidence is mandatory, even for the fastest candidate."""
import unittest

import phase7_metrics as metrics
import phase7_score as matrix


class DecisionTests(unittest.TestCase):
    def setUp(self):
        self.inputs = metrics.load(matrix.EVIDENCE / "observations.json")
        self.samples = metrics.load(matrix.EVIDENCE / "lifecycle.json")

    def test_published_totals(self):
        result = matrix.published()
        self.assertEqual({host: row["total"] for host, row in result.items()},
                         {"wpf": 77.50, "electron": 76.55, "avalonia": 68.80})

    def test_unresolved_or_failed_boundary_is_excluded(self):
        for gate in matrix.SAFETY:
            for outcome in ("fail", None, "unknown"):
                with self.subTest(gate=gate, outcome=outcome):
                    self.inputs["electron"][gate] = outcome
                    scores = matrix.score(self.inputs, self.samples)
                    self.assertEqual(scores["electron"], {"eligible": False, "total": None})
                    self.assertEqual(scores["wpf"]["total"], 77.50)
            self.inputs["electron"][gate] = "pass"

    def test_unobserved_feature_has_no_credit(self):
        self.inputs["electron"]["nativeZoom"] = True
        self.assertEqual(matrix.score(self.inputs, self.samples)["electron"]["total"], 80.55)

    def test_missing_evidence_or_mixed_run_invalidates_table(self):
        self.inputs["avalonia"].pop("access")
        with self.assertRaises(ValueError):
            matrix.score(self.inputs, self.samples)
        self.inputs = metrics.load(matrix.EVIDENCE / "observations.json")
        self.inputs["run"] = "2-1"
        with self.assertRaises(ValueError):
            matrix.score(self.inputs, self.samples)
