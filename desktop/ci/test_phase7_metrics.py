"""Synthetic lifecycle records exercise validation and scoring without Windows."""
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import phase7
import phase7_metrics as metrics
import windows


class MetricsTests(unittest.TestCase):
    def setUp(self):
        record = phase7.verify_sources()
        self.samples = []
        self.report = dict(run=record["run"], revision=record["revision"], samples=self.samples,
                           device=dict(os="Windows", webview="test-runtime", cores=2,
                                       width=1024, height=768, dpi=96))
        for host, (_, exe, _, _) in windows.APPS.items():
            for i in (2, 1, 3, 4):
                self.samples.append(dict(
                    host=host, attempt=i, close="forced" if i == 4 else "normal", readyMs=100*i,
                    idleMs=2000, shutdownMs=20*i, survivors=0,
                    processes=[dict(role=role, name=name, workingSetBytes=1024*i, cpuMs=2.5*i)
                               for role, name in [("shell", exe[:-4]), ("engine", "Studio.Engine"),
                                                  ("renderer", "browser"), ("renderer", "utility")]]))

    def test_aggregates_processes_before_median_and_separates_forced_exit(self):
        result = metrics.summarize(self.report)
        self.assertEqual(result.keys(), windows.APPS.keys())
        for data in result.values():
            self.assertEqual(data, dict(medianReadyMs=200, medianWorkingSetBytes=8192,
                                       medianIdleCpuMs=20, medianIdleCpuPercentOneCore=1,
                                       medianShutdownMs=40, forcedShutdownMs=80))
        self.assertNotIn("test-runtime", json.dumps(result))

    def reject(self, obj, **bad):
        for field, value in bad.items():
            with self.subTest(field=field), patch.dict(obj, {field: value}), self.assertRaises(ValueError):
                metrics.summarize(self.report)

    def test_powershell_encoding_and_duplicate_keys(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "lifecycle.json"
            path.write_text(json.dumps(self.report), encoding="utf-8-sig")
            self.assertEqual(metrics.load(path), self.report)
            path.write_text('{"survivors": 1, "survivors": 0}', encoding="utf-8")
            with self.assertRaises(ValueError):
                metrics.load(path)

    def test_reference_and_device(self):
        self.reject(self.report, run="1-1", revision="0"*40, samples=self.samples[:-1])
        self.reject(self.report["device"], os="", webview=None, width=0, dpi=True, cores=-1)
        del self.report["device"]["height"]
        with self.assertRaises(ValueError):
            metrics.summarize(self.report)

    def test_incomplete_or_misclassified_launches(self):
        self.reject(self.samples[0], host="other", attempt=1, close="forced", idleMs=1499,
                    readyMs=True, shutdownMs=-1, survivors=1)
        self.reject(self.samples[3], shutdownMs=15001, close="normal", survivors=False, processes=[])
        self.reject(self.samples[3]["processes"][0], role="engine")

    def test_incomplete_process_evidence(self):
        self.reject(self.samples[0]["processes"][0], name="App.EXE", role="helper", cpuMs=False,
                    workingSetBytes=-1)
        self.reject(self.samples[3]["processes"][1], cpuMs=float("nan"), workingSetBytes=0.5)
        self.reject(self.samples[-1], processes=self.samples[-1]["processes"][:2])
