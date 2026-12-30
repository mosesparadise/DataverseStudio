"""T25 closed, synthetic configuration and error-envelope regression checks."""
from pathlib import Path
import runpy
import unittest

HERE = Path(__file__).resolve().parent
checks = runpy.run_path(str(HERE / "stage-check.py"))
project = "dvs-smoke-cccc3333eeee"
prefix = "10.44.99"


def slot():
    return {
        "name": project,
        "volumes": {name: {"name": project + "_" + name} for name in ("fixtures", "tls_data")},
        "networks": {
            "ingress": {"name": project + "_ingress"},
            "studio": {"name": project + "_studio", "internal": True,
                       "ipam": {"config": [{"subnet": prefix + ".0/28"}]}},
        },
        "services": {
            "web": {
                "environment": {
                    "Studio__TrustedProxy": prefix + ".2", "Studio__Origin": "https://studio.test",
                    "Studio__AllowedOrigins__0": "https://salesuat.crm4.dynamics.com",
                    "Studio__AllowedOrigins__1": "https://serviceqa.crm.dynamics.com",
                    "Studio__EnableTraceReads": "false", "Studio__EnableSavedViews": "false",
                    "Studio__EnableTraceLinks": "false", "Studio__EnableBookmarks": "false",
                    "Studio__EnableAnalytics": "false",
                },
                "networks": {"studio": {"ipv4_address": prefix + ".3"}},
                "volumes": [{"type": "volume", "source": "fixtures", "target": "/run/studio", "read_only": True}],
            },
            "proxy": {
                "environment": {"STUDIO_HOST": "studio.test"},
                "networks": {"studio": {"ipv4_address": prefix + ".2"}, "ingress": {}},
                "ports": [{"host_ip": "127.0.0.1", "target": 8443, "protocol": "tcp"}],
                "volumes": [
                    {"type": "bind", "source": str(HERE / "Caddyfile"),
                     "target": "/etc/caddy/Caddyfile", "read_only": True},
                    {"type": "bind", "source": str(HERE / "internal.caddy"),
                     "target": "/etc/caddy/issuer.caddy", "read_only": True},
                    {"type": "volume", "source": "tls_data", "target": "/data"},
                ],
            },
        },
    }


class Staging(unittest.TestCase):
    def test_slot(self):
        checks["check_slot"](slot(), project, prefix)

    def test_rejects_changed_configuration(self):
        for path, replacement in [
            (["volumes", "fixtures", "name"], "shared"),
            (["networks", "studio", "internal"], False),
            (["networks", "ingress", "external"], True),
            (["services", "proxy", "ports", 0, "host_ip"], "0.0.0.0"),
            (["services", "proxy", "volumes", 1, "source"], str(HERE / "issuer.caddy")),
            (["services", "web", "volumes", 0, "type"], "bind"),
            (["services", "web", "volumes", 0, "read_only"], False),
            (["services", "web", "ports"], [{"target": 8080}]),
            (["services", "web", "environment", "Studio__TrustedProxy"], "172.30.79.2"),
            (["services", "web", "environment", "Studio__AllowedOrigins__2"], "https://extra.crm.dynamics.com"),
            *[(["services", "web", "environment", "Studio__Enable" + flag], "true")
              for flag in checks["SWITCHES"]],
        ]:
            with self.subTest(path=path):
                config = slot()
                parent = config
                for key in path[:-1]:
                    parent = parent[key]
                parent[path[-1]] = replacement
                with self.assertRaises(ValueError):
                    checks["check_slot"](config, project, prefix)

    def test_denials_must_be_sanitized(self):
        fault = {"code": "authentication_required", "diagnosticRef": "v" * 43}
        checks["check_fault"](fault, fault["code"])
        for invalid in ({"code": "other"}, {"profiles": []}, {"diagnosticRef": "invalid"}):
            with self.assertRaises(ValueError):
                checks["check_fault"]({**fault, **invalid}, fault["code"])


if __name__ == "__main__":
    unittest.main()
