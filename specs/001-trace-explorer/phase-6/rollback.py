"""Synthetic two-build rollback checks. No deployment commands or live approval."""
import argparse
from collections import Counter
import json
from pathlib import Path
import xml.etree.ElementTree as ET

import candidate

PRIOR = "560c66897f15ba4bdd960a2971aa00071b2aae46"
OPTIONAL = dict(zip(candidate.FLAGS[1:], ("SavedViews", "TraceLinks", "Bookmarks", "Analytics"), strict=True))
CHECKS = {
    "A01_verified_account_owns_the_new_scope_until_disconnect": 4,
    "T16_C06_H09_stock_walkthrough_masks_both_fields_and_rechecks_retention": 1,
    "Catalog_operator_without_investigation_permission_never_probes_a_trace": 1,
    "T19_H11_emergency_stop_then_cold_restart_and_restore_never_resume_a_previous_read": 1,
}


def check_pair(current, prior):
    # Compare schemas and synthetic catalog, never an operator's private settings.
    for path in ("hosted/Studio.Catalog/ProfileCatalog.cs", "hosted/Studio.Catalog.Tests/catalog.fixture.json",
                 "deploy/vps/Caddyfile", "deploy/vps/issuer.caddy"):
        if (current / path).read_bytes() != (prior / path).read_bytes():
            raise ValueError("Catalog or TLS policy mismatch")
    for file in ("settings.env.example", "compose.yaml"):
        path = Path("deploy/vps") / file
        lines = (current / path).read_text().splitlines()
        for env, prop in OPTIONAL.items():
            added = (f"STUDIO_ENABLE_{env}=false" if file == "settings.env.example" else
                     f"      Studio__Enable{prop}: ${{STUDIO_ENABLE_{env}:-false}}")
            if lines.count(added) != 1:
                raise ValueError("Unexpected feature setting")
            lines.remove(added)
        if lines != (prior / path).read_text().splitlines():
            raise ValueError("Previous configuration is incompatible")
    if (prior / "hosted/Studio.Web/SavedViews.cs").exists():
        raise ValueError("Unexpected saved view store on historical build")


def verify_results(trx):
    root = ET.fromstring(trx)
    results = root.findall("./{*}Results/{*}UnitTestResult")
    names = [r.get("testName", "") for r in results]
    methods = Counter(n.partition("(")[0] for n in names)
    expected = {"Studio.Web.Tests.ConnectionTests." + m: count for m, count in CHECKS.items()}
    if (len(names) != len(set(names)) or methods != expected or
            any(r.get("outcome") != "Passed" for r in results)):
        raise ValueError("Missing, duplicated or failed restoration evidence")
    return len(names)


def evidence(manifest, checkout, image, restored, results):
    record = candidate.receipt(manifest, checkout, image)
    candidate.receipt(manifest, PRIOR, restored)
    if image == restored:
        raise ValueError("Cold restart is insufficient for the two-build rehearsal")
    return {**record, "syntheticPredecessor": PRIOR, "restoredImageId": restored,
            "historicalHostTests": verify_results(results), "continuity": manifest["continuity"],
            "productionFallback": "stop-service"}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", action="store_true", help="print the fixed historical commit")
    parser.add_argument("--previous", type=Path, help="checkout exported from the historical commit")
    parser.add_argument("--record", nargs=4, metavar=("CHECKOUT", "IMAGE", "PREVIOUS_IMAGE", "TRX"))
    args = parser.parse_args()
    if args.source:
        print(PRIOR)
    elif args.previous:
        manifest = candidate.verify()
        check_pair(candidate.ROOT, args.previous)
        if args.record:
            revision, image, previous, trx = args.record
            print(json.dumps(evidence(manifest, revision, image, previous, Path(trx).read_bytes()), indent=2))
        else:
            print("Synthetic pair compatible with all switches disabled and state isolated")
    else:
        parser.error("Provide --source or --previous")
