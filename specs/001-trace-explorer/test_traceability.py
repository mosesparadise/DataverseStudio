"""Exercise the checker on disposable copies, including wrong but valid IDs."""
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
MATRIX = "phase-0/requirements.md"


class TraceabilityTests(unittest.TestCase):
    def setUp(self):
        sandbox = tempfile.TemporaryDirectory()
        self.addCleanup(sandbox.cleanup)
        self.work = Path(sandbox.name) / "specs" / HERE.name
        files = ["spec.md", "backlog.csv", "check_traceability.py", MATRIX,
                 "../../docs/product-requirements.md", "../../docs/implementation-plan.md"]
        for file in [*files, *(f.name for f in HERE.glob("*.feature"))]:
            target = self.work / file
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(HERE / file, target)

    def run_check(self):
        return subprocess.run(
            [sys.executable, "check_traceability.py"], cwd=self.work,
            text=True, capture_output=True, timeout=10,
        )

    def test_reference(self):
        result = self.run_check()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("16 requirements, 28 tasks, 32 scenarios, 51 matrix links", result.stdout)

    def test_rejects_drift(self):
        rows = (HERE / MATRIX).read_text(encoding="utf-8").splitlines()
        first = next(line for line in rows if line.startswith("| ENV-01 |"))
        cases = [
            (MATRIX, first, "", "Evidence matrix missing ENV-01"),
            (MATRIX, first, first + "\n" + first, "Duplicate matrix row for ENV-01"),
            (MATRIX, "ENV-01 | P0", "ENV-01 | P1", "ENV-01 matrix priority"),
            (MATRIX, "G1 · @A01", "G2 · @A01", "ENV-01 matrix first gate"),
            (MATRIX, "| Partially demonstrated |", "| Signed off |", "invalid classification"),
            (MATRIX, "@A01 @A02", "@A03 @A02", "ENV-01 matrix missing @A01"),
            (MATRIX, "@A01 @A02", "@A01 @A01 @A02", "repeated matrix examples"),
            ("spec.md", "| ENV-01 | G1 |", "| ENV-01 | G1 |\n| ENV-01 | G1 |", "Duplicate requirement"),
            ("acceptance.feature", "@A01 @ENV-01", "@A01 @ENV-01 @ENV-01", "repeats a requirement"),
            ("acceptance.feature", "@A01 @ENV-01", "@A02 @ENV-01", "repeated scenario A02"),
            ("backlog.csv", "Product,T01,", "Product,T02,", "T02 has a missing, cyclic"),
            ("backlog.csv", "0,Week 1,G0,QA,", "1,Week 1,G1,QA,", "acceptance text of T01"),
        ]
        for name, before, after, message in cases:
            with self.subTest(expected=message):
                original = (HERE / name).read_text(encoding="utf-8")
                self.assertIn(before, original)
                copy = self.work / name
                try:
                    copy.write_text(original.replace(before, after, 1), encoding="utf-8")
                    result = self.run_check()
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn(message, result.stderr)
                finally:
                    shutil.copyfile(HERE / name, copy)


if __name__ == "__main__":
    unittest.main()
