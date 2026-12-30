from copy import deepcopy
from hashlib import sha256
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import candidate
import pilot
import release
import rollback
import rollout
from test_rollback import sample


COMMIT = "f" * 40
BUILD = ("sha256:" + "a" * 64, "sha256:" + "b" * 64,
         f"<TestRun><Results>{sample()}</Results><Comment>private test output</Comment></TestRun>")


class Release(unittest.TestCase):
    def test_no_live_permissions_approvals_or_unsigned_fallback(self):
        data = json.loads((release.HERE / "decision.json").read_bytes())
        manifest = candidate.verify()
        release.validate(data, manifest)
        for field, bad in (("decision", "pass"), ("candidate", "x" * 64), ("scope", "live"),
                           ("expansion_allowed", 0), ("expansion_allowed", True),
                           ("enabledDirectories", ["new"]), ("liveResponders", ["operator"]),
                           ("liveReviewDate", "today"), ("livePostReleaseReview", "booked"),
                           ("approvedPredecessor", rollback.PRIOR), ("notes", "sensitive")):
            with self.subTest(field=field), self.assertRaises(ValueError):
                release.validate({**data, field: bad}, manifest)
        for key in ("gates", "signatures"):
            for field in data[key]:
                with self.subTest(field=field), self.assertRaises(ValueError):
                    release.validate({**data, key: {**data[key], field: "approved"}}, manifest)
        for field in ("profiles", "consent", "isolation", "connectionVerification"):
            changed = deepcopy(data)
            changed["directoryReview"][0][field] = "approved"
            with self.subTest(field=field), self.assertRaises(ValueError):
                release.validate(changed, manifest)

    def test_every_receipt_and_outcome_is_bound_to_the_same_checkout(self):
        files = release.packet(COMMIT, BUILD, ["769", "2"])
        record = json.loads(files["release.json"])
        self.assertEqual(record["workflow"], {"id": "769", "attempt": "2"})
        self.assertEqual(record["images"], {"candidate": BUILD[0], "syntheticPredecessor": BUILD[1]})
        for name in ("slot.json", "rollback.json"):
            result = json.loads(files[name])
            self.assertEqual(result["checkout"], COMMIT)
            self.assertEqual(result["candidate"], record["candidate"])
            self.assertEqual(result["dockerImageId"], BUILD[0])
            self.assertEqual(result["gate"], record["decision"])
        restored = json.loads(files["rollback.json"])
        self.assertEqual(restored["restoredImageId"], BUILD[1])
        self.assertEqual(restored["historicalHostTests"], 7)
        self.assertEqual(len(record["openItems"]), 14)
        self.assertEqual(record["pilot"], pilot.review())
        self.assertEqual(len(record["pilot"]["failures"]), 2)
        self.assertEqual(len(record["cohortDecisions"]), 8)
        self.assertEqual(len(record["exerciseReview"]["agenda"]), 4)
        self.assertNotIn(b"private test output", b"".join(files.values()))
        self.assertNotIn(b"../", files["runbook.md"])
        self.assertIn(COMMIT.encode(), files["runbook.md"])

    def test_source_review_cannot_claim_any_run_or_images(self):
        files = release.packet(COMMIT)
        record = json.loads(files["release.json"])
        self.assertIsNone(record["workflow"])
        self.assertIsNone(record["images"])
        self.assertNotIn("slot.json", files)
        self.assertNotIn("rollback.json", files)
        self.assertIn(b"Source review only", files["REVIEW.md"])
        self.assertIn(b"G6 HOLD", files["REVIEW.md"])
        self.assertIn("rollout.html", files)
        self.assertIn("runbook.md", files)
        self.assertIn("release-notes.md", files)
        self.assertEqual(files, release.packet(COMMIT))
        sums = files.pop("SHA256SUMS").decode()
        self.assertEqual(sums, "".join(f"{sha256(files[k]).hexdigest()}  {k}\n" for k in sorted(files)))

    def test_malformed_build_or_changed_outcome_blocks_the_handoff(self):
        for args in (("main",), (COMMIT, None, ["123", "1"]), (COMMIT, BUILD, ["123", "x"]),
                     (COMMIT, (BUILD[0], BUILD[0], BUILD[2])), (COMMIT, (*BUILD[:2], "<TestRun/>"))):
            with self.subTest(args=args[0]), self.assertRaises(ValueError):
                release.packet(*args)
        report = rollout.review()
        report["cycles"][1]["decision"] = "review"
        with patch.object(rollout, "review", return_value=report), self.assertRaises(ValueError):
            release.packet(COMMIT)

    def test_counter_drift_duplicate_keys_and_redirected_inputs_are_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            for name in (*release.DOCUMENTS, *release.RECORDS):
                (root / name).write_bytes((release.HERE / name).read_bytes())
            with patch.object(release, "HERE", root):
                release.inputs()
                source = root / "cycles.json"
                original = source.read_bytes()
                data = json.loads(original)
                data["exercises"][0]["cycles"][0]["shifts"][0]["total"] += 1
                source.write_bytes(release.encode(data))
                with self.assertRaisesRegex(ValueError, "Changed support"):
                    release.inputs()
                source.write_bytes(b'{"mode":"synthetic",' + original[1:])
                with self.assertRaises(ValueError):
                    release.inputs()
                source.rename(root / "replacement.json")
                source.symlink_to(root / "replacement.json")
                with self.assertRaisesRegex(ValueError, "redirected"):
                    release.inputs()

    def test_uncommitted_or_moving_checkout_cannot_emit_a_receipt(self):
        with patch("subprocess.check_output", return_value=" M runbook.md"), self.assertRaises(ValueError):
            release.checkout()
        with tempfile.TemporaryDirectory() as root:
            target = Path(root) / "packet"
            with patch("sys.argv", ["release", "--out", str(target)]), \
                    patch.object(release, "checkout", side_effect=[COMMIT, "c" * 40]), self.assertRaises(ValueError):
                release.main()
            self.assertFalse(target.exists())
