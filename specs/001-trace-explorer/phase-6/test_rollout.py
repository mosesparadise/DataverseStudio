"""T27. Qualifying observations can only advance a simulation."""
from copy import deepcopy
import json
import unittest
from unittest.mock import patch

import pilot
import rollout


class Rollout(unittest.TestCase):
    def setUp(self):
        self.source = json.loads(rollout.INPUT.read_text())
        self.pilot = pilot.review()

    def evaluate(self):
        return rollout.evaluate(self.source, self.pilot)

    @property
    def stages(self):
        return self.source["exercises"][0]["cycles"]

    def test_rehearsal_preserves_baseline_failures_and_holds_even_after_three_healthy_cycles(self):
        report = rollout.review()
        self.assertFalse(report["expansion_allowed"])
        self.assertEqual(report["gate"], "hold")
        self.assertEqual(report["pilot"]["failures"], self.pilot["failures"])
        self.assertEqual(len(report["pilot"]["incidents"]), 1)
        cycles = report["cycles"]
        self.assertEqual([r["decision"] for r in cycles],
                         ["review", "pause", "blocked", "observe", "stop", "review", "review", "review"])
        self.assertEqual(cycles[0]["health"]["totals"]["total"], 800)
        pause = cycles[1]
        self.assertEqual(len(pause["reasons"]), 2)
        self.assertEqual(pause["health"]["totals"]["throttled"], 23)
        self.assertEqual(pause["health"]["totals"]["slow"], 33)
        self.assertEqual(pause["health"]["totals"]["total"], 630)
        self.assertEqual(cycles[4]["incidentCounts"],
                         {"events": 1, "reads": 300, "baselineEvents": 0, "baselineReads": 200})

    def test_urgent_findings_override_incomplete_or_blocked_cycles(self):
        self.assertEqual(set(rollout.STOP), {"disclosure", "tenant_mismatch", "organization_mismatch",
                                             "unsupported_caller", "wrong_population"})
        for incident in rollout.STOP:
            self.stages[2]["incidents"] = [incident]
            self.assertEqual(self.evaluate()[2]["decision"], "stop")

    def test_missed_h16_thresholds_and_earlier_holds_block_later_exposure(self):
        self.pilot["thresholds_met"] = False
        self.assertEqual(self.evaluate()[0]["decision"], "pause")
        self.assertEqual(self.evaluate()[1]["decision"], "stop")
        self.pilot["disclosures"] = 1
        self.assertEqual(self.evaluate()[0]["decision"], "stop")

    def test_no_cycle_can_be_skipped_or_backdated(self):
        original = deepcopy(self.stages[1])
        for key, value in [("cohort", "new"), ("profile", "sales-uat"), ("profile", "other"),
                           ("start", self.stages[0]["start"]), ("observedThrough", original["start"]),
                           ("shifts", []), ("incidents", ["unknown"]), ("notes", "private")]:
            self.stages[1] = {**original, key: value}
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.evaluate()
        self.stages[1] = original
        self.stages.pop()
        with self.assertRaises(ValueError):
            self.evaluate()
        self.stages.pop(1)
        with self.assertRaises(ValueError):
            self.evaluate()

    def test_a_single_unresolved_incident_or_denial_spike_blocks_advancement(self):
        self.stages[0]["incidents"] = ["other"]
        self.assertEqual(self.evaluate()[0]["decision"], "pause")
        self.stages[0]["incidents"] = []
        self.stages[0]["shifts"][0]["denied"] = 4
        self.assertEqual(self.evaluate()[0]["decision"], "pause")

    def test_no_scope_or_approval_override(self):
        with patch.object(rollout, "CATALOG_SHA", "changed"), self.assertRaises(ValueError):
            self.evaluate()
        with self.assertRaises(ValueError):
            json.loads('{"mode":"synthetic","mode":"synthetic"}', object_pairs_hook=rollout.unique)
        for item, key, value in [(self.pilot, "expansion_allowed", True), (self.source, "mode", "live"),
                                 (self.source, "baselineIncidents", False), (self.source, "approval", True)]:
            with patch.dict(item, {key: value}), self.assertRaises(ValueError):
                self.evaluate()
