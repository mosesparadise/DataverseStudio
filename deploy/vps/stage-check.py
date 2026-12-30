"""Reject an unsafe synthetic Compose slot before creating any resources."""
import json
from pathlib import Path
import re
import sys

SWITCHES = ("TraceReads", "SavedViews", "TraceLinks", "Bookmarks", "Analytics")
HERE = Path(__file__).resolve().parent


def require(ok, check):
    if not ok:
        raise ValueError(f"Rejected staging configuration ({check})")


def check_slot(config, project, prefix):
    require(re.fullmatch(r"dvs-smoke-[0-9a-f]{12}", project) and config["name"] == project, "project")
    require(re.fullmatch(r"10\.\d{1,3}\.\d{1,3}", prefix), "private network")
    for group, names in (("networks", {"studio", "ingress"}), ("volumes", {"fixtures", "tls_data"})):
        require(set(config[group]) == names, group)
        for name, item in config[group].items():
            require(item["name"] == f"{project}_{name}" and not item.get("external")
                    and not item.get("driver_opts"), "project ownership")

    network = config["networks"]["studio"]
    require(network.get("internal") is True
            and [c["subnet"] for c in network["ipam"]["config"]] == [prefix + ".0/28"], "application subnet")
    services = config["services"]
    require(set(services) == {"web", "proxy"}, "services")
    web, proxy = services["web"], services["proxy"]
    require(set(web["networks"]) == {"studio"} and not web.get("ports")
            and web["networks"]["studio"]["ipv4_address"] == prefix + ".3", "private web")
    require(set(proxy["networks"]) == {"studio", "ingress"}
            and proxy["networks"]["studio"]["ipv4_address"] == prefix + ".2", "proxy")
    ports = proxy["ports"]
    require(len(ports) == 1 and ports[0].get("host_ip") == "127.0.0.1" and ports[0]["target"] == 8443
            and not ports[0].get("published") and ports[0]["protocol"] == "tcp", "loopback only")

    def mounts(service):
        return {(m["type"], m["source"], m["target"], m.get("read_only", False)) for m in service["volumes"]}

    require(mounts(web) == {("volume", "fixtures", "/run/studio", True)}, "disposable catalog")
    require(mounts(proxy) == {
        ("volume", "tls_data", "/data", False),
        ("bind", str(HERE / "Caddyfile"), "/etc/caddy/Caddyfile", True),
        ("bind", str(HERE / "internal.caddy"), "/etc/caddy/issuer.caddy", True),
    }, "internal issuer")
    require(proxy["environment"] == {"STUDIO_HOST": "studio.test"}, "staging hostname")
    env = web["environment"]
    require(env["Studio__TrustedProxy"] == prefix + ".2" and env["Studio__Origin"] == "https://studio.test",
            "trusted HTTPS proxy")
    require({k: v for k, v in env.items() if k.lower().startswith("studio__enable")} ==
            {"Studio__Enable" + switch: "false" for switch in SWITCHES}, "switches default off")
    require({k: v for k, v in env.items() if k.lower().startswith("studio__allowedorigins")} == {
        "Studio__AllowedOrigins__0": "https://salesuat.crm4.dynamics.com",
        "Studio__AllowedOrigins__1": "https://serviceqa.crm.dynamics.com",
    }, "synthetic allowlist")


def check_fault(body, expected):
    require(set(body) == {"code", "diagnosticRef"} and body["code"] == expected and
            re.fullmatch(r"[A-Za-z0-9_-]{43}", body["diagnosticRef"]), "sanitized API denial")


if __name__ == "__main__":
    try:
        if sys.argv[1] == "config":
            check_slot(json.load(sys.stdin), *sys.argv[2:])
        elif sys.argv[1] == "fault":
            check_fault(json.load(sys.stdin), sys.argv[2])
        else:
            sys.exit("Unknown staging check")
    except (IndexError, KeyError, TypeError, ValueError) as error:
        sys.exit(str(error) if type(error) is ValueError else "Malformed staging evidence")
