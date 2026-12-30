"""T27 · Compare the reviewed H16 fixture and rehearse adverse outcomes."""
import json
from pathlib import Path
import unittest
from unittest.mock import patch

import pilot


def attempts():
    return json.loads((pilot.PHASE4 / "rehearsal.json").read_text(encoding="utf-8"))


class PilotReview(unittest.TestCase):
    def test_h16_frozen_comparison_preserves_failures_incidents_and_hold(self):
        result = pilot.review()
        expected = (pilot.PHASE4 / "scorecard.expected.json").read_text(encoding="utf-8")
        self.assertEqual(json.dumps(result, indent=2) + "\n", expected)
        self.assertEqual((result["attempts_per_tool"], result["paired"]), (12, 10))
        self.assertEqual([f["reason"] for f in result["failures"]], ["coached", "wrong_target"])
        self.assertEqual([i["category"] for i in result["incidents"]], ["other"])
        self.assertIs(result["thresholds_met"], True)
        self.assertIs(result["expansion_allowed"], False)
        self.assertEqual(result["decision"], "hold_synthetic_only")

    def test_h16_disclosure_or_missed_target_blocks_even_with_other_passes(self):
        scoring = pilot._scorecard()
        for tool, field, value, criterion in (
            ("baseline", "incident", "disclosure", "no_disclosures"),
            ("studio", "incident", "disclosure", "no_disclosures"),
            ("studio", "explained", False, "uncertainty"),
            ("studio", "coached", True, "uncoached_completion"),
            ("studio", "seconds", 600, "median_reduction"),
        ):
            with self.subTest(tool=tool, criterion=criterion):
                sample = attempts()
                targets = sample["pairs"] if field == "seconds" else sample["pairs"][:1]
                for pair in targets:
                    pair[tool][field] = value
                result = scoring.score(sample)
                self.assertIs(result["criteria"][criterion], False)
                self.assertIs(result["thresholds_met"], False)
                self.assertIs(result["expansion_allowed"], False)
                self.assertEqual(result["decision"], "hold_synthetic_only")

    def test_frozen_inputs_reject_drift_even_when_the_summary_is_unchanged(self):
        sample = attempts()
        sample["pairs"][0]["studio"]["seconds"] += 1
        self.assertEqual(pilot._scorecard().score(sample), pilot.review())
        original = Path.read_bytes
        for file, content in (
            ("rehearsal.json", json.dumps(sample).encode()),
            ("rehearsal.json", b'{"mode":"synthetic","mode":"live"}'),
            ("rehearsal.json", b'{"private":"forbidden marker"'),
            ("scorecard.expected.json", b'{"decision":"pass"}'),
            ("scorecard.py", b"invalid scoring rules"),
        ):
            def read(path):
                return content if path.name == file else original(path)

            with self.subTest(file=file), patch.object(Path, "read_bytes", read):
                with self.assertRaisesRegex(ValueError, "Keep expansion on hold"):
                    pilot.review()

    def test_review_recomputes_and_rejects_unexpected_or_unsafe_results(self):
        scoring = pilot._scorecard()
        for change in ({"failures": []}, {"incidents": []}, {"expansion_allowed": True},
                       {"expansion_allowed": 0}, {"decision": "pass"}, {"mode": "live"}):
            result = pilot.review() | change
            with self.subTest(change=change), patch.object(pilot, "_scorecard", return_value=scoring):
                with patch.object(scoring, "score", return_value=result) as score:
                    with self.assertRaisesRegex(ValueError, "Keep expansion on hold"):
                        pilot.review()
                    score.assert_called_once_with(attempts())


if __name__ == "__main__":
    unittest.main()
