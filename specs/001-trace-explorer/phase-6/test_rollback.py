import tempfile
import unittest
from pathlib import Path

import candidate
import rollback


def sample():
    return "".join(
        f'<UnitTestResult testName="Studio.Web.Tests.ConnectionTests.{name}({i})" outcome="Passed"/>'
        for name, count in rollback.CHECKS.items() for i in range(count))


class Rollback(unittest.TestCase):
    def record(self, data, restored="b"):
        return rollback.evidence(candidate.verify(), candidate.BASE, "sha256:" + "a" * 64,
                                 "sha256:" + restored * 64,
                                 "<TestRun><Results>" + data + "</Results></TestRun>")

    def test_synthetic_restoration_is_never_an_approved_fallback(self):
        record = self.record(sample())
        self.assertEqual(record["historicalHostTests"], 7)
        self.assertEqual(record["productionFallback"], "stop-service")
        self.assertEqual(record["gate"], "hold")
        self.assertEqual(record["continuity"]["privateViews"], "isolate")
        with self.assertRaises(ValueError):
            self.record(sample(), restored="a")

    def test_missing_duplicate_failed_or_skipped_evidence_is_rejected(self):
        data = sample()
        for damaged in ("", data + data, data.replace("Passed", "Failed", 1),
                        data.replace("Passed", "NotExecuted", 1), data.replace("(1)", "(0)"),
                        data.replace("Catalog_operator", "Renamed")):
            with self.assertRaises(ValueError):
                self.record(damaged)

    def test_configuration_and_mount_changes_require_reassessment(self):
        with tempfile.TemporaryDirectory() as directory:
            prior = Path(directory)
            for path in ["hosted/Studio.Catalog/ProfileCatalog.cs", "hosted/Studio.Catalog.Tests/catalog.fixture.json",
                         "deploy/vps/Caddyfile", "deploy/vps/issuer.caddy", "deploy/vps/compose.yaml",
                         "deploy/vps/settings.env.example"]:
                target = prior / path
                target.parent.mkdir(exist_ok=True, parents=True)
                lines = (candidate.ROOT / path).read_bytes().splitlines(keepends=True)
                target.write_bytes(b"".join(line for line in lines if not any(
                    ("STUDIO_ENABLE_" + flag).encode() in line for flag in rollback.OPTIONAL)))
            rollback.check_pair(candidate.ROOT, prior)
            store = prior / "hosted/Studio.Web/SavedViews.cs"
            store.parent.mkdir()
            store.touch()
            with self.assertRaises(ValueError):
                rollback.check_pair(candidate.ROOT, prior)
            store.unlink()
            for path in ["deploy/vps/compose.yaml", "deploy/vps/Caddyfile", "deploy/vps/settings.env.example"]:
                file = prior / path
                old = file.read_bytes()
                file.write_bytes(old + b"change\n")
                with self.assertRaises(ValueError):
                    rollback.check_pair(candidate.ROOT, prior)
                file.write_bytes(old)
