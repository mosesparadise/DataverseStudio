"""Validate a matched T30 Windows run. Emit numeric results without machine identifiers."""
import argparse
import json
from pathlib import Path
from statistics import median

import phase7
import windows


def check(condition):
    if not condition:
        raise ValueError("Invalid or incomplete Windows lifecycle evidence")


def fields(obj, names):
    check(isinstance(obj, dict) and obj.keys() == set(names.split()))


def integer(value, minimum=0):
    return type(value) is int and minimum <= value < 2**63


def measure(sample):
    fields(sample, "host attempt close readyMs shutdownMs idleMs survivors processes")
    host = sample["host"]
    check(isinstance(host, str) and host in windows.APPS)
    check(integer(sample["attempt"], 1) and sample["attempt"] <= 4)
    check(sample["close"] == ("forced" if sample["attempt"] == 4 else "normal"))
    check(integer(sample["idleMs"], 1500) and integer(sample["readyMs"], 1)
          and integer(sample["shutdownMs"]) and sample["shutdownMs"] <= 15000)
    check(integer(sample["survivors"]) and sample["survivors"] == 0)
    processes = sample["processes"]
    check(isinstance(processes, list))
    memory = cpu = 0
    roles = []
    for process in processes:
        fields(process, "role name workingSetBytes cpuMs")
        name, role, used = process["name"], process["role"], process["cpuMs"]
        check(isinstance(name, str) and name.strip() and name == name.strip() and not name.lower().endswith(".exe"))
        check(role in ("shell", "engine", "renderer"))
        check(integer(process["workingSetBytes"]) and
              (integer(used) or type(used) is float and 0 <= used < 2**63))
        memory += process["workingSetBytes"]
        cpu += used
        roles.append(role)
    check(roles.count("shell") == roles.count("engine") == 1 and "renderer" in roles)
    return {"ReadyMs": sample["readyMs"], "ShutdownMs": sample["shutdownMs"],
            "WorkingSetBytes": memory, "IdleCpuMs": cpu, "IdleCpuPercentOneCore": 100 * cpu / sample["idleMs"]}


def summarize(report):
    fields(report, "run revision device samples")
    record = phase7.verify_sources()
    check(all(report[key] == record[key] for key in ("run", "revision")))
    device = report["device"]
    fields(device, "os cores width height dpi webview")
    check(all(integer(device[key], 1) for key in ("cores", "width", "height", "dpi")))
    check(all(isinstance(device[key], str) and device[key].strip() for key in ("os", "webview")))
    check(isinstance(report["samples"], list) and len(report["samples"]) == 4 * len(windows.APPS))
    attempts = {host: {} for host in windows.APPS}
    for sample in report["samples"]:
        row = measure(sample)
        group = attempts[sample["host"]]
        check(sample["attempt"] not in group)
        group[sample["attempt"]] = row
    # Exactly four distinct attempts per host follow from the bounds and total above.
    result = {}
    for host, group in attempts.items():
        result[host] = {"median" + key: round(median(group[i][key] for i in (1, 2, 3)), 3) for key in group[1]}
        result[host]["forcedShutdownMs"] = group[4]["ShutdownMs"]
    return result


def load(path):
    def distinct(items):
        obj = dict(items)
        check(len(obj) == len(items))
        return obj

    return json.loads(path.read_text(encoding="utf-8-sig"), object_pairs_hook=distinct)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("report", type=Path)
    args = parser.parse_args()
    print(json.dumps(summarize(load(args.report)), allow_nan=False, separators=(",", ":")))
