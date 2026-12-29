#!/usr/bin/env python3
"""Offline T03 checks of draft shapes and synthetic examples. No network or live identity."""
from datetime import datetime
import json
from pathlib import Path
import re

from jsonschema import Draft202012Validator, FormatChecker

ROOT = Path(__file__).resolve().parent


def check(condition, message):
    if not condition:
        raise ValueError(message)


def unique_object(pairs):
    obj = {}
    for key, value in pairs:
        check(key not in obj, f"Duplicate JSON property {key}")
        obj[key] = value
    return obj


def read(path):
    return json.loads((ROOT / path).read_text(encoding="utf-8"), object_pairs_hook=unique_object)


api = read("hosted-v1.openapi.json")
schemas = api["components"]["schemas"]
formats = FormatChecker()


def time_ticks(value):
    """Compare UTC timestamps without losing the optional seventh fractional digit."""
    check(re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,7})?Z", value),
          "Expected UTC with trailing Z")
    base, _, fraction = value[:-1].partition(".")
    delta = datetime.fromisoformat(base) - datetime(1970, 1, 1)
    return (delta.days * 86400 + delta.seconds) * 10_000_000 + int(fraction.ljust(7, "0"))


@formats.checks("date-time", raises=(ValueError, TypeError))
def utc(value):
    if isinstance(value, str):
        time_ticks(value)
    return True


def resolve(ref):
    check(ref.startswith("#/components/"), f"External or unknown reference {ref}")
    node = api
    for part in ref[2:].split("/"):
        node = node[part.replace("~1", "/").replace("~0", "~")]
    return node


def inspect_refs(node):
    if isinstance(node, dict):
        if "$ref" in node:
            resolve(node["$ref"])
        for value in node.values():
            inspect_refs(value)
    elif isinstance(node, list):
        for item in node:
            inspect_refs(item)


def matches(schema, payload):
    # Resolve local component refs from the schema root. No remote retrieval.
    root = {"components": {"schemas": schemas}, "allOf": [schema]}
    return Draft202012Validator(root, format_checker=formats).is_valid(payload)


def accepts(name, payload):
    return matches(schemas[name], payload)


def document_checks():
    check(api["openapi"] == "3.1.0" and api["info"]["x-review-status"] == "proposed",
          "Unexpected contract version or review status")
    check(api["servers"][0]["url"] == "https://studio.example.invalid/api/v1",
          "This contract is an offline example")
    inspect_refs(api)
    for schema in schemas.values():
        Draft202012Validator.check_schema(schema)
    paths = api["paths"]
    check(set(paths) == {"/session", "/connections", "/disconnect", "/searches",
                         "/investigations", "/pages", "/details", "/views", "/resolve"}, "Endpoint set changed")
    operations = {}
    for path, methods in paths.items():
        method = "get" if path == "/session" else "post"
        check(set(methods) == {method}, f"Wrong method on {path}")
        op = methods[method]
        name = op["operationId"]
        check(name not in operations, f"Repeated operation {name}")
        operations[name] = op
        security = {"SessionCookie": []}
        headers = set()
        if method == "post":
            security["AntiForgery"] = []
            headers = {"Origin", "X-Studio-Generation"}
            if path not in ("/connections", "/disconnect", "/views"):
                headers.add("X-Request-Revision")
        check(op["security"] == [security], f"Invalid security on {path}")
        actual = [resolve(p["$ref"]) for p in op.get("parameters", [])]
        check({p["name"] for p in actual if p["in"] == "header" and p["required"]} == headers,
              f"Required headers changed on {path}")
        for response in op["responses"].values():
            target = resolve(response["$ref"]) if "$ref" in response else response
            cache = resolve(target["headers"]["Cache-Control"]["$ref"])
            check(cache["required"] and cache["schema"]["const"] == "no-store",
                  f"Missing no-store on {name}")
    return operations


def body_check(definition, fixture, field):
    content = definition.get("content")
    check(bool(content) == (field in fixture), f"{fixture['name']} unexpected {field} body")
    if content:
        check(matches(content["application/json"]["schema"], fixture[field]),
              f"{fixture['name']} invalid {field} schema")


def fixtures(operations, cases, success):
    seen = set()
    for case in cases:
        op = operations[case["operation"]]
        check((200 <= case["status"] < 300) == success, case["name"])
        body_check(op.get("requestBody", {}), case, "request")
        response = op["responses"][str(case["status"])]
        if "$ref" in response:
            response = resolve(response["$ref"])
        body_check(response, case, "response")
        request = case.get("request", {})
        if request.get("kind") == "createdOn":
            delta = time_ticks(request["to"]) - time_ticks(request["from"])
            valid = 0 < delta <= 86400 * 10_000_000
            check(valid == (case["status"] != 400), case["name"])
        if success and case["operation"] == "readDetail":
            result = case["response"]
            check(all(result[key] == request[key] for key in request), case["name"])
        if case["operation"] == "resolveTrace" and case["status"] == 404:
            check(case["response"]["code"] == "selection_unavailable", case["name"])
        seen.add(case["operation"])
    if success:
        check(seen == set(operations), "Missing success example for an operation")


def invariants(cases):
    # Track read identity across the example. The server must enforce real scope independently.
    reads, cursors = {}, {}
    scopes = {}
    linked = set()
    for case in cases:
        request = case.get("request", {})
        result = case.get("response", {})
        if case["operation"] == "getSession" and result["activeScope"]:
            scopes[result["generation"]] = result["activeScope"]
        if case["operation"] == "resolveTrace":
            scope = scopes.get(result["generation"])
            check(scope and scope["profileKey"] == request["profileKey"]
                  and scope["organizationId"].lower() == request["organizationId"].lower(),
                  "Link resolved outside the verified destination")
            row, = result["rows"]
            check(row["traceLogId"].lower() == request["traceLogId"].lower()
                  and (row["correlationId"] or "").lower() == (request["correlationId"] or "").lower(),
                  "Linked row or correlation changed")
            check(result["readRef"] not in reads, "Link reused a prior search")
            linked.add(request["correlationId"] is None)
        if case["operation"] == "expandInvestigation":
            check(request["hitId"] in reads[request["searchRef"]], "Expansion lacked a hit")
        if case["operation"] == "readDetail":
            check(request["traceLogId"] in reads[request["investigationRef"]], "Unknown detail")
        if "readRef" not in result:
            continue
        key = result["readRef"]
        binding = tuple(result[k] for k in ("readRef", "readKind", "requestRevision", "generation"))
        if "cursor" in request:
            check(cursors.pop(request["cursor"]) == binding, "Continuation changed scope")
        if result["nextCursor"]:
            cursors[result["nextCursor"]] = binding
        rows = reads.setdefault(key, set())
        for row in result["rows"]:
            check(row["traceLogId"] not in rows, "Duplicate delivered row")
            rows.add(row["traceLogId"])
        check(result["retrievedCount"] == len(rows), "Progress diverged")
        for update in result["exceptionUpdates"]:
            check(update["traceLogId"] in rows, "Unknown classification row")
    check(not cursors, "Unfinished synthetic walkthrough")
    check(linked == {True, False}, "Exercise both isolated and grouped links")
    link = next(x["response"] for x in cases if x["operation"] == "resolveTrace")
    for rows in ([], link["rows"] * 2):
        check(not accepts("ResolvedSearchPage", {**link, "rows": rows}), "Link did not resolve a single hit")

    page = next(x["response"] for x in cases if x["operation"] == "searchTraces")
    detail = next(x["response"] for x in cases if x["operation"] == "readDetail")
    row = page["rows"][0]
    for field in ("messageBlock", "exceptionDetails", "configuration", "secureConfiguration",
                  "profile", "parentExecutionId", "accessToken"):
        check(not accepts("TraceRow", {**row, field: "rejected"}), f"Summary accepted {field}")
    check(not accepts("Detail", {**detail, "exceptionDetails": "rejected"}), "Sibling field leaked")
    check(not accepts("Page", {**page, "retrievalState": "loading"}), "Missing continuation")
    check(not accepts("Page", {**page, "retrievalState": "partial"}), "Missing partial warning")
    check(not accepts("Page", {**page, "retrievalState": "empty"}), "Empty page contained rows")
    check(accepts("SearchRequest", {"kind": "correlationId", "id": row["correlationId"]}),
          "Typed correlation unsupported")
    boundary = {"kind": "createdOn", "from": "2026-12-28T10:00:00Z", "to": "2026-12-29T10:00:00Z"}
    check(accepts("SearchRequest", boundary), "24-hour request rejected")
    check(time_ticks(boundary["to"]) - time_ticks(boundary["from"]) == 86400 * 10_000_000,
          "UTC calculation changed")


if __name__ == "__main__":
    ops = document_checks()
    good = read("examples/success.json")
    denied = read("examples/negative.json")
    invalid = read("examples/invalid.json")
    fixtures(ops, good, True)
    fixtures(ops, denied, False)
    for case in invalid:
        check(not accepts(case["schema"], case["payload"]), f"Accepted {case['name']}")
    invariants(good)
    print(f"PASS (draft, offline): {len(ops)} operations, {len(good)} successes, "
          f"{len(denied)} error responses and {len(invalid)} rejected shapes.")
