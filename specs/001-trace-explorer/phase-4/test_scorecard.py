"""H16 synthetic scoring checks. All fixtures are constructed without pilot records."""
import json
import unittest

import scorecard


def attempts(count=10):
    def attempt(variant, seconds):
        return dict(variant=variant, seconds=seconds, result="correct", coached=False,
                    explained=True, incident="none")

    pairs = []
    for i in range(count):
        baseline_first = i % 2 == 0
        pairs.append(dict(
            case=("nested", "missing", "ambiguous", "exceptions")[i % 4],
            first="baseline" if baseline_first else "studio",
            baseline=attempt("A" if baseline_first else "B", 100),
            studio=attempt("B" if baseline_first else "A", 70),
        ))
    return dict(mode="synthetic", pairs=pairs)


class PilotRehearsal(unittest.TestCase):
    def test_exact_cutoffs_can_pass_but_never_authorize_expansion(self):
        data = attempts(20)
        for i in (0, 1):
            data["pairs"][i]["studio"]["coached"] = True
        for i in (2, 3):
            data["pairs"][i]["studio"]["explained"] = False
        result = scorecard.score(scorecard.load(json.dumps(data)))
        self.assertEqual(result["studio_completed"], 18)
        self.assertEqual(result["studio_accurate"], 20)
        self.assertEqual(result["studio_explained"], 18)
        self.assertEqual(result["paired"], 18)
        self.assertEqual(result["reduction_percent"], 30)
        self.assertEqual(len(result["failures"]), 2)
        self.assertIs(result["thresholds_met"], True)
        self.assertIs(result["expansion_allowed"], False)

    def test_ten_successful_pairs_are_required_even_at_ninety_percent_completion(self):
        for count in (9, 10):
            with self.subTest(count=count):
                data = attempts(count)
                if count == 10:
                    data["pairs"][0]["studio"]["result"] = "wrong_target"
                result = scorecard.score(data)
                self.assertEqual(result["paired"], 9)
                self.assertEqual(result["studio_completed"], 9)
                self.assertIs(result["criteria"]["uncoached_completion"], True)
                self.assertIs(result["criteria"]["timing_evidence"], False)
                self.assertIs(result["thresholds_met"], False)

    def test_incomplete_case_coverage_blocks_otherwise_strong_results(self):
        data = attempts()
        for pair, case in zip(data["pairs"][4:8], ("exceptions", "nested", "missing", "ambiguous")):
            pair["case"] = case
        self.assertIs(scorecard.score(data)["thresholds_met"], True)
        for pair in data["pairs"]:
            if pair["case"] == "ambiguous":
                pair["case"] = "nested"
        result = scorecard.score(data)
        self.assertIs(result["criteria"]["case_coverage"], False)
        self.assertIs(result["thresholds_met"], False)

    def test_only_joint_successes_contribute_to_both_medians(self):
        data = attempts(13)
        # Each tool has eleven successes. Only ten timings match.
        for i, pair in enumerate(data["pairs"][:10]):
            pair["baseline"]["seconds"] = 96 + i
            pair["studio"]["seconds"] = 65 + i
        data["pairs"][10]["baseline"]["result"] = "abandoned"
        data["pairs"][10]["studio"]["seconds"] = 1
        data["pairs"][11]["studio"]["result"] = "wrong_environment"
        data["pairs"][11]["baseline"]["seconds"] = 1
        data["pairs"][12]["studio"]["coached"] = True
        data["pairs"][12]["baseline"]["result"] = "timeout"
        result = scorecard.score(data)
        self.assertEqual(result["paired"], 10)
        self.assertEqual(result["baseline_median_s"], 100.5)
        self.assertEqual(result["studio_median_s"], 69.5)
        self.assertAlmostEqual(result["reduction_percent"], 100 * 31 / 100.5, places=6)
        self.assertEqual(result["studio_completed"], 11)
        self.assertEqual(result["studio_accurate"], 12)
        self.assertEqual(result["studio_explained"], 13)
        self.assertCountEqual(
            [(f["pair"], f["tool"], f["reason"]) for f in result["failures"]],
            [(11, "baseline", "abandoned"), (12, "studio", "wrong_environment"),
             (13, "studio", "coached"), (13, "baseline", "timeout")],
        )
        self.assertIs(result["thresholds_met"], False)

    def test_no_medians_for_disjoint_successes(self):
        data = attempts()
        for pair in data["pairs"]:
            pair[pair["first"]]["result"] = "timeout"
        result = scorecard.score(data)
        self.assertEqual(result["paired"], 0)
        self.assertEqual(len(result["failures"]), 10)
        for key in ("baseline_median_s", "studio_median_s", "reduction_percent"):
            self.assertIsNone(result[key])
        self.assertIs(result["thresholds_met"], False)
        self.assertIs(result["expansion_allowed"], False)

    def test_disclosure_on_either_tool_blocks_an_otherwise_passing_score(self):
        for tools in (("baseline",), ("studio",), ("baseline", "studio")):
            with self.subTest(tools=tools):
                data = attempts()
                for tool in tools:
                    data["pairs"][0][tool]["incident"] = "disclosure"
                result = scorecard.score(data)
                self.assertEqual(result["disclosures"], len(tools))
                self.assertIs(result["thresholds_met"], False)
                self.assertIs(result["expansion_allowed"], False)

    def test_incidents_are_retained_even_when_timings_are_excluded(self):
        data = attempts(11)
        pair = data["pairs"][-1]
        pair["baseline"].update(result="timeout", incident="disclosure")
        pair["studio"].update(result="wrong_target", incident="other")
        result = scorecard.score(data)
        self.assertEqual(result["paired"], 10)
        self.assertEqual(len(result["incidents"]), 2)
        self.assertEqual(result["disclosures"], 1)
        self.assertIs(result["thresholds_met"], False)

    def test_near_misses_are_never_rounded_up_to_a_pass(self):
        for metric in ("completion", "explanation", "reduction"):
            with self.subTest(metric=metric):
                data = attempts(109)
                if metric == "reduction":
                    for pair in data["pairs"]:
                        pair["baseline"]["seconds"] = 1001
                        pair["studio"]["seconds"] = 701
                else:
                    # 98/109 rounds to 90% if scored using displayed whole percentages.
                    for pair in data["pairs"][:11]:
                        if metric == "completion":
                            pair["studio"]["coached"] = True
                        else:
                            pair["studio"]["explained"] = False
                result = scorecard.score(data)
                self.assertGreaterEqual(result["paired"], 10)
                self.assertIs(result["thresholds_met"], False)


class ClosedInput(unittest.TestCase):
    def test_missing_or_unsolicited_fields_at_every_level(self):
        for path in ((), ("pairs", 0), ("pairs", 0, "baseline"), ("pairs", 0, "studio")):
            data = attempts()
            node = data
            for key in path:
                node = node[key]
            for key in list(node):
                with self.subTest(path=path, missing=key):
                    removed = node.pop(key)
                    with self.assertRaises(ValueError):
                        scorecard.score(data)
                    node[key] = removed
            with self.subTest(path=path, extra="notes"):
                node["notes"] = "diagnostic text"
                with self.assertRaises(ValueError):
                    scorecard.score(data)

    def test_type_confusion_unknown_labels_and_free_text_are_rejected(self):
        for field, values in {
                "seconds": [0, -1, True, 1.5, "30", None],
                "variant": ["C", None],
                "coached": [0, "false"],
                "explained": [1, "yes"],
                "result": ["almost", {}, "correct\nnotes"],
                "incident": ["disclosure details", [], None],
        }.items():
            for value in values:
                with self.subTest(field=field, value=value):
                    data = attempts()
                    data["pairs"][-1]["studio"][field] = value
                    with self.assertRaises(ValueError):
                        scorecard.score(data)

    def test_reject_real_records_and_malformed_containers(self):
        for data in ({"mode": "pilot", "pairs": attempts()["pairs"]},
                     {"mode": "synthetic", "pairs": {}},
                     {"mode": "synthetic", "pairs": [None]}):
            with self.assertRaises(ValueError):
                scorecard.score(data)

    def test_case_labels_tool_order_and_variant_assignment_are_enforced(self):
        for field in ("case", "first", "both_variants", "same_variant"):
            with self.subTest(field=field):
                data = attempts()
                pair = data["pairs"][5]
                if field == "case":
                    pair["case"] = "operator notes"
                elif field == "first":
                    pair["first"] = "baseline"
                    pair["baseline"]["variant"], pair["studio"]["variant"] = "A", "B"
                elif field == "both_variants":
                    pair["baseline"]["variant"], pair["studio"]["variant"] = "A", "B"
                else:
                    pair["baseline"]["variant"] = "A"
                with self.assertRaises(ValueError):
                    scorecard.score(data)

    def test_duplicate_keys_are_rejected_before_json_can_overwrite_evidence(self):
        text = json.dumps(attempts())
        for field in ('"mode": "synthetic"', '"case": "nested"', '"incident": "none"'):
            with self.subTest(field=field):
                self.assertIn(field, text)
                duplicate = text.replace(field, f"{field}, {field}", 1)
                with self.assertRaises(ValueError):
                    scorecard.load(duplicate)


if __name__ == "__main__":
    unittest.main()
