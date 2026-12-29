"""Check the recorded browser distributions independently of the TypeScript reporter."""
import csv
from math import isfinite
from pathlib import Path
import unittest


class Measurements(unittest.TestCase):
    def test_recorded_distributions(self):
        for name, expected in [
            ("samples.csv", [180.5, 498, 29.9, 41.9]),
            ("t18-samples.csv", [229.1, 586.8, 32.6, 55.2]),
            ("t19-samples.csv", [238.8, 585.1, 28.3, 60.4]),
        ]:
            with self.subTest(name=name), Path(__file__).with_name(name).open() as source:
                rows = list(csv.DictReader(source))
                self.assertEqual(len(rows), 406)
                for row in rows:
                    for field, value in row.items():
                        if field.endswith("_ms"):
                            self.assertTrue(isfinite(float(value)) and float(value) >= 0)
                controls = [r["outcome"] for r in rows if r["series"] == "control"]
                self.assertEqual(controls, ["failed", "throttled"])
                for task, target, p95 in zip(("search", "graph", "selection", "view"),
                                             (3000, 5000, 200, 200), expected, strict=True):
                    series = [r for r in rows if r["series"] == task]
                    self.assertEqual([int(r["iteration"]) for r in series], list(range(101)))
                    self.assertTrue(all(r["outcome"] == "ok" for r in series))
                    self.assertEqual([r["run"] for r in series], ["cold"] + ["warm"] * 100)
                    measured = sorted(float(r["elapsed_ms"]) for r in series[1:])[94]
                    self.assertEqual(round(measured, 1), p95)
                    self.assertLessEqual(measured, target)
