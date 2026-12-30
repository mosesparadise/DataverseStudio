"""Synthetic evidence cannot resolve acceptance gaps or erase their dispositions."""
import unittest

from defects import load_ledger, unique_fields, validate


class DefectReview(unittest.TestCase):
    def test_review_inventory(self):
        ledger = load_ledger()
        validate(ledger)
        discrepancies = [item["criterion"] for item in ledger["items"] if item["kind"] == "discrepancy"]
        self.assertEqual(discrepancies, ["INS-01/C06"])

    def test_no_signoff(self):
        for change in ({"scope": "live"}, {"decision": "pass"}, {"approved": True}, {"gates": {}}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                validate(load_ledger() | change)
        for gate in load_ledger()["gates"]:
            ledger = load_ledger()
            ledger["gates"][gate] = "approved"
            with self.subTest(gate=gate), self.assertRaises(ValueError):
                validate(ledger)

    def test_every_open_item_is_required_exactly_once(self):
        ledger = load_ledger()
        for index, item in enumerate(ledger["items"]):
            rows = ledger["items"].copy()
            rows.pop(index)
            with self.subTest(key=item["id"]), self.assertRaises(ValueError):
                validate(ledger | {"items": rows})
        rows.append(rows[0])
        with self.assertRaises(ValueError):
            validate(ledger | {"items": rows})
        with self.assertRaises(ValueError):
            unique_fields([("decision", "pass"), ("decision", "hold")])

    def test_discrepancy_cannot_be_downgraded_or_disconnected(self):
        for key, value in (("kind", "evidence"), ("gate", "G4"), ("criterion", "INS-01/H09"),
                           ("severity", "minor"), ("disposition", "closed"), ("source", "phase-4/t19.md"),
                           ("source", "phase-3/missing.md"), ("retest", " "), ("owner", None),
                           ("observed", ""), ("waiver", "approved")):
            ledger = load_ledger()
            discrepancy = next(item for item in ledger["items"] if item["id"] == "masked-detail")
            discrepancy[key] = value
            with self.subTest(field=key), self.assertRaises(ValueError):
                validate(ledger)


if __name__ == "__main__":
    unittest.main()
