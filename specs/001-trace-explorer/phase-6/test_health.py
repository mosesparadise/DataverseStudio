"""T27 operational counters and synthetic pause rules."""

import unittest

from health import assess


def sample(total=100, **changes):
    return dict({"total": total, "denied": 0, "partial": 0, "throttled": 0,
                 "error": 0, "rejected": 0, "cancelled": 0, "slow": 0}, **changes)


class SyntheticHealth(unittest.TestCase):
    def test_complete_cycle_means_review_only_and_equality_is_allowed(self):
        baseline = sample(200, denied=6, error=2)
        shift = sample(partial=2, slow=5, throttled=3, denied=3, error=1)
        report = assess(baseline, [shift] * 3)
        self.assertEqual(report["decision"], "review")
        self.assertEqual(report["reasons"], [])
        self.assertEqual(report["flags"], [])

    def test_cancellations_stay_in_denominator_and_slow_calls_overlap_outcomes(self):
        first = sample(10, cancelled=6, rejected=4, slow=10)
        report = assess(sample(80, cancelled=4), [first, sample(70), sample(20)])
        self.assertEqual(report["totals"], sample(cancelled=6, rejected=4, slow=10))
        self.assertEqual(set(report["measures"]), set(first) - {"total"})
        self.assertEqual(report["measures"]["cancelled"], {
            "count": 6, "denominator": 100, "percent": 6,
            "baseline_count": 4, "baseline_denominator": 80, "baseline_percent": 5,
        })
        self.assertEqual(report["measures"]["slow"]["percent"], 10)
        first["cancelled"] = 0
        self.assertEqual(report["windows"][0], sample(10, cancelled=6, rejected=4, slow=10))

    def test_incomplete_cycle_and_missing_traffic_hold_without_imputing_rates(self):
        for shifts in ([], [sample(0)], [sample()], [sample(), sample()], [sample(0)] * 3):
            result = assess(sample(), shifts)
            self.assertEqual(result["decision"], "observe")
            self.assertTrue(result["reasons"])
            for metric in result["measures"].values():
                self.assertEqual(metric["percent"], 0 if result["totals"]["total"] else None)

    def test_pauses_require_consecutive_breaches_of_the_same_metric(self):
        for key, count in (("slow", 6), ("throttled", 4)):
            high = sample(**{key: count})
            for pair in ([high, high], [sample(), high, high], [high, high, sample()]):
                self.assertEqual(assess(sample(), pair)["decision"], "pause")
            for middle, decision in ((sample(), "review"), (sample(0), "observe")):
                self.assertEqual(assess(sample(), [high, middle, high])["decision"], decision)
        self.assertEqual(assess(sample(), [sample(slow=6), sample(throttled=4), sample()])["decision"],
                         "review")

    def test_partial_breach_pauses_even_before_cycle_completion_or_during_gaps(self):
        shifts = [sample(0), sample(49, partial=1)]
        report = assess(sample(), shifts)
        self.assertEqual(report["decision"], "pause")
        self.assertTrue(any("Partial" in reason for reason in report["reasons"]))
        self.assertTrue(any("no read traffic" in reason for reason in report["reasons"]))

    def test_denial_and_error_spikes_flag_even_with_low_pooled_rate(self):
        baseline = sample(1000, denied=50, error=10)
        shifts = [sample(20, denied=2), sample(50, error=1), sample(1000)]
        result = assess(baseline, shifts)
        self.assertEqual(len(result["flags"]), 2)
        self.assertIn("shift 1", result["flags"][0])
        self.assertIn("shift 2", result["flags"][1])

    def test_decisions_never_round_large_ratios_to_limit(self):
        n = 10**18
        high = sample(n, slow=n // 20 + 1, throttled=3*n // 100 + 1,
                      denied=n // 10 + 1, error=n // 10 + 1)
        baseline = sample(10, denied=1, error=1)
        result = assess(baseline, [high, high, sample(n, partial=n // 50 + 1)])
        self.assertEqual(result["decision"], "pause")
        self.assertEqual(len(result["reasons"]), 3)
        self.assertEqual(len(result["flags"]), 4)

    def test_closed_input_rejects_invalid_types_unrelated_fields_and_impossible_counts(self):
        for bad in (None, [], {}, sample(error=-1), sample(total=1.5), sample(slow=True),
                    sample(partial="1"), sample(denied=None), sample(trace="private"),
                    sample(10, cancelled=7, rejected=4), sample(20, slow=21), sample(0, error=1)):
            for baseline, windows in ((bad, [sample()]), (sample(), [sample(), bad])):
                with self.assertRaises(ValueError) as failure:
                    assess(baseline, windows)
                self.assertNotIn("private", str(failure.exception))
        for invalid in (None, (), {}, "text", [sample()] * 4):
            with self.assertRaises(ValueError):
                assess(sample(), invalid)
        with self.assertRaises(ValueError):
            assess(sample(0), [])


if __name__ == "__main__":
    unittest.main()
