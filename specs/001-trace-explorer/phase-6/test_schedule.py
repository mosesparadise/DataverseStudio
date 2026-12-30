"""H11/H16. Coverage must match the exercise even while expansion is blocked."""
import copy
import json
import unittest
from unittest.mock import patch

import rollout
import schedule


class Schedule(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = schedule.review()
        cls.report = rollout.review()

    def test_three_days_include_standby_and_a_separate_review(self):
        shifts = self.data["shifts"]
        self.assertEqual(len(shifts), 9)
        self.assertEqual(shifts[0]["start"], "2026-12-07T00:00:00Z")
        self.assertEqual(shifts[-1]["end"], "2026-12-10T00:00:00Z")
        for shift in shifts:
            self.assertNotEqual(shift["primary"], shift["backup"])
        self.assertEqual(self.report["cycles"][2]["decision"], "blocked")
        self.assertEqual(self.report["cycles"][2]["incidentCounts"]["reads"], 0)
        self.assertEqual(self.data["review"]["start"], "2026-12-10T10:00:00Z")
        self.assertIs(self.data["expansion_allowed"], False)

    def test_gap_overlap_foreign_profile_wrong_cohort_or_uncovered_shift(self):
        for change in ({"start": "2026-12-07T08:00:01Z"}, {"end": "2026-12-07T16:00:01Z"},
                       {"start": "2026-12-07T08:00:00"}, {"profile": "service-qa"},
                       {"cohort": "Linden support"}, {"primary": "sim-reserve-b"},
                       {"backup": ""}, {"primary": "live-operator"}, {"page": True}):
            data = copy.deepcopy(self.data)
            data["shifts"][1].update(change)
            with self.subTest(change=change), self.assertRaises(ValueError):
                schedule.validate(data, self.report)
        with self.assertRaises(ValueError):
            schedule.validate(self.data | {"shifts": self.data["shifts"][:-1]}, self.report)

    def test_reject_wrong_exercise_live_authority_or_meeting(self):
        for change in ({"exercise": "Healthy rotation"}, {"scope": "live"}, {"gate": "pass"},
                       {"expansion_allowed": 0}, {"invite": True}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                schedule.validate(self.data | change, self.report)
        for change in ({"start": "2026-12-09T10:00:00Z"}, {"end": None}, {"participants": []},
                       {"agenda": []}, {"recipient": "external"}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                schedule.validate(self.data | {"review": self.data["review"] | change}, self.report)

    def test_shifted_source_cycle_and_duplicate_fields_fail_closed(self):
        report = copy.deepcopy(self.report)
        report["cycles"][2]["start"] = "2026-12-10T00:00:00Z"
        with self.assertRaises(ValueError):
            schedule.validate(self.data, report)
        with patch.object(schedule, "INPUT") as source:
            source.read_text.return_value = '{"scope":"live",' + json.dumps(self.data)[1:]
            with self.assertRaisesRegex(ValueError, "Release remains on hold"):
                schedule.review()


if __name__ == "__main__":
    unittest.main()
