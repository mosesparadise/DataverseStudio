"""T27 report structure, offline policy and safe rendering of synthetic exercises."""
from base64 import b64encode
import hashlib
from html.parser import HTMLParser
import re
import unittest

from dashboard import render
from rollout import review


class Markup(HTMLParser):
    def __init__(self, document):
        super().__init__()
        self.tags = []
        self.feed(document)
        self.close()

    def handle_starttag(self, tag, attrs):
        self.tags.append((tag, dict(attrs)))


class Dashboard(unittest.TestCase):
    def test_each_exercise_has_a_label_decision_and_compared_counts(self):
        data = review()
        html = render(data)
        tags = Markup(html).tags
        self.assertEqual(sum(t == "option" for t, _ in tags), len(data["cycles"]))
        self.assertEqual([a["data-decision"] for _, a in tags if "data-decision" in a],
                         [c["decision"] for c in data["cycles"]])
        for cycle in data["cycles"]:
            self.assertIn(f"{cycle['exercise']} · {cycle['cohort']}", html)
            counts = cycle["incidentCounts"]
            self.assertIn(f"Cycle · {counts['events']:,} / {counts['reads']:,} reads", html)
            self.assertIn(f"Baseline · {counts['baselineEvents']:,} / {counts['baselineReads']:,} reads", html)
        for label in ("G6 · Hold", "Phase 4 pilot rehearsal", "Failed attempts (2)", "34.5%",
                      "Disclosures recorded · 0", "Unavailable", data["candidate"]):
            self.assertIn(label, html)

    def test_only_the_pinned_inline_script_and_css_are_needed(self):
        html = render(review())
        self.assertIn("default-src 'none'", html)
        for name in ("style", "script"):
            blocks = re.findall(f"<{name}>(.*?)</{name}>", html, re.DOTALL)
            self.assertEqual(len(blocks), 1)
            digest = b64encode(hashlib.sha256(blocks[0].encode()).digest()).decode()
            self.assertIn(f"{name}-src 'sha256-{digest}'", html)
        for name, attrs in Markup(html).tags:
            self.assertFalse(set(attrs) & {"src", "href", "action", "style"})
            self.assertFalse(any(key.startswith("on") for key in attrs))

    def test_markup_in_labels_never_becomes_executable(self):
        data = review()
        marker = '</script><script src="https://invalid.example"></script>'
        data["cycles"][0]["exercise"] = marker
        data["cycles"][0]["reasons"] = [marker]
        data["pilot"]["failures"][0]["tool"] = marker
        html = render(data)
        self.assertNotIn(marker, html)
        self.assertIn("&lt;/script&gt;", html)
        self.assertEqual(sum(t == "script" for t, _ in Markup(html).tags), 1)

    def test_dashboard_refuses_live_or_approved_scope(self):
        data = review()
        for patch in ({"scope": "live"}, {"gate": "approved"}, {"expansion_allowed": True},
                      {"cycles": []}, {"pilot": {**data["pilot"], "expansion_allowed": True}}):
            with self.subTest(field=next(iter(patch))), self.assertRaises(ValueError):
                render({**data, **patch})


if __name__ == "__main__":
    unittest.main()
