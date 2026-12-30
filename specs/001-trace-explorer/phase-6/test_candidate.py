from pathlib import Path
import shutil
import tempfile
import unittest

import candidate


class CandidateTests(unittest.TestCase):
    def test_rehearsal_never_supplies_a_production_restore_target(self):
        manifest = candidate.verify()
        self.assertIsNone(manifest["previousApprovedRelease"])
        self.assertEqual(manifest["fallback"], "stop-service")
        self.assertEqual(manifest["continuity"],
                         {"session": "invalidate", "cursor": "invalidate", "privateViews": "isolate"})

    def test_reject_changed_source_contract_and_configuration(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for patterns in candidate.FILES.values():
                for pattern in patterns:
                    for src in candidate.ROOT.glob(pattern):
                        dest = root / src.relative_to(candidate.ROOT)
                        dest.parent.mkdir(exist_ok=True, parents=True)
                        shutil.copyfile(src, dest)
            target = root / candidate.HERE.relative_to(candidate.ROOT)
            target.mkdir(exist_ok=True)
            shutil.copyfile(candidate.HERE / "candidate.json", target / "candidate.json")
            candidate.verify(root)
            for path in ("hosted/client/index.html", "hosted/Studio.Web/Deployment.cs",
                         "specs/001-trace-explorer/contracts/hosted-v1.openapi.json",
                         "deploy/vps/compose.yaml", "Dockerfile"):
                with self.subTest(path=path):
                    file = root / path
                    before = file.read_bytes()
                    file.write_bytes(before + b" ")
                    with self.assertRaises(ValueError):
                        candidate.verify(root)
                    file.write_bytes(before)
            settings = root / "deploy/vps/settings.env.example"
            settings.write_text(settings.read_text().replace("=false", "=true"))
            with self.assertRaisesRegex(ValueError, "defaults"):
                candidate.verify(root)

    def test_receipt_requires_pinned_ids(self):
        manifest = candidate.verify()
        digest = "sha256:" + "a" * 64
        self.assertEqual(candidate.receipt(manifest, candidate.BASE, digest)["gate"], "hold")
        for commit, image in [("main", digest), (candidate.BASE, "studio:latest")]:
            with self.assertRaises(ValueError):
                candidate.receipt(manifest, commit, image)
