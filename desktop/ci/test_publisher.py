"""Exercise the publisher's Bash helper without a real CLI, account or tenant."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "register-studio.sh"
RESOURCE = "00000007-0000-0000-c000-000000000000"
TENANT = "11111111-1111-4111-8111-111111111111"
SCOPE = "22222222-2222-4222-8222-222222222222"
CLIENT = "33333333-3333-4333-8333-333333333333"
ACCOUNT = {"environmentName": "AzureCloud", "tenantId": TENANT}
PERMISSION = {"value": "user_impersonation", "id": SCOPE, "isEnabled": True}
CRM = {"appId": RESOURCE, "oauth2PermissionScopes": [PERMISSION]}
# Responses for the two preflights, POST, tenant recheck, SP creation and verification.
SUCCESS = [ACCOUNT, "0", CRM, ACCOUNT, "0", CLIENT, ACCOUNT, "", CLIENT]

AZ = """#!/usr/bin/env python3
import json, sys
from pathlib import Path
log = Path('calls')
index = len(log.read_text().splitlines())
with log.open('a') as out:
    print(json.dumps(sys.argv[1:]), file=out)
reply = json.loads(Path('replies').read_text())[index]
if reply is None:
    sys.exit(1)
print(reply if isinstance(reply, str) else json.dumps(reply))
"""


@unittest.skipUnless(os.name == "posix" and shutil.which("bash") and shutil.which("jq"),
                     "The Cloud Shell helper requires Bash and jq")
class PublisherTests(unittest.TestCase):
    def invoke(self, replies=SUCCESS, *, answer="CREATE", existing=False, success=False):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            # No fallback to any installed az, user shell settings or Azure credentials.
            (root / "python3").symlink_to(sys.executable)
            (root / "jq").symlink_to(shutil.which("jq"))
            (root / "az").write_text(AZ)
            (root / "az").chmod(0o700)
            (root / "calls").touch()
            (root / "replies").write_text(json.dumps(replies))
            output = root / "Studio.Desktop.clientid"
            if existing:
                output.write_text("keep")
            result = subprocess.run([shutil.which("bash"), str(SCRIPT)], cwd=root,
                                    env={"PATH": temp, "HOME": temp}, input=answer + "\n",
                                    capture_output=True, text=True, timeout=15)
            self.assertEqual(result.returncode, 0 if success else 1, result.stderr)
            calls = [json.loads(line) for line in (root / "calls").read_text().splitlines()]
            return calls, output.read_bytes() if output.exists() else None

    def test_one_public_client_one_delegated_scope_no_secrets_or_consent(self):
        calls, output = self.invoke(success=True)
        self.assertEqual(output, (CLIENT + "\n").encode())
        account = ["account", "show", "--output", "json"]
        check = ["ad", "app", "list", "--filter", "displayName eq 'Dataverse Studio Desktop'",
                 "--query", "length(@)", "--output", "tsv"]
        scope = ["ad", "sp", "show", "--id", RESOURCE, "--output", "json"]
        self.assertEqual(calls[:5], [account, check, scope, account, check])
        post = calls[5]
        self.assertEqual(post[:6], ["rest", "--method", "post", "--url",
                                   "https://graph.microsoft.com/v1.0/applications", "--body"])
        self.assertEqual(json.loads(post[6]), {
            "displayName": "Dataverse Studio Desktop",
            "signInAudience": "AzureADMultipleOrgs",
            "publicClient": {"redirectUris": ["http://localhost"]},
            "requiredResourceAccess": [{"resourceAppId": RESOURCE,
                                        "resourceAccess": [{"id": SCOPE, "type": "Scope"}]}],
        })
        self.assertEqual(post[7:], ["--query", "appId", "--output", "tsv"])
        self.assertEqual(calls[6:], [
            account,
            ["ad", "sp", "create", "--id", CLIENT, "--output", "none"],
            ["ad", "sp", "show", "--id", CLIENT, "--query", "appId", "--output", "tsv"],
        ])

    def test_refuse_unapproved_registration_before_post(self):
        for index, invalid in [
            (0, dict(ACCOUNT, environmentName="AzureUSGovernment")),
            (0, dict(ACCOUNT, tenantId="invalid")), (1, None), (1, "1"),
            (2, dict(CRM, appId=CLIENT)), (2, dict(CRM, oauth2PermissionScopes=[])),
            (2, dict(CRM, oauth2PermissionScopes=[PERMISSION, PERMISSION])),
            (3, dict(ACCOUNT, tenantId=CLIENT)), (4, "1"),
        ]:
            with self.subTest(index=index, reply=invalid):
                replies = SUCCESS.copy()
                replies[index] = invalid
                calls, output = self.invoke(replies)
                self.assertEqual(len(calls), index + 1)
                self.assertIsNone(output)

    def test_permission_must_be_explicitly_enabled_and_exact(self):
        for change in [{"value": "other"}, {"isEnabled": False}, {"isEnabled": "false"},
                       {"id": "00000000-0000-0000-0000-000000000000"}]:
            with self.subTest(change=change):
                replies = SUCCESS.copy()
                replies[2] = dict(CRM, oauth2PermissionScopes=[dict(PERMISSION, **change)])
                calls, output = self.invoke(replies)
                self.assertEqual(len(calls), 3)
                self.assertIsNone(output)

    def test_cancellation_and_existing_file_never_create(self):
        for answer in ("", "create"):
            calls, output = self.invoke(answer=answer)
            self.assertEqual(len(calls), 3)
            self.assertIsNone(output)
        calls, output = self.invoke(existing=True)
        self.assertEqual(len(calls), 1)
        self.assertEqual(output, b"keep")

    def test_refuse_invalid_registration_or_unverified_enterprise_application(self):
        for index, invalid in [(5, None), (5, CLIENT + "\nextra"), (6, dict(ACCOUNT, tenantId=SCOPE)),
                               (8, None), (8, SCOPE)]:
            with self.subTest(index=index, reply=invalid):
                replies = SUCCESS.copy()
                replies[index] = invalid
                calls, output = self.invoke(replies)
                self.assertEqual(len(calls), index + 1)
                # A confirmed app ID is recoverable without a duplicate registration.
                self.assertEqual(output, None if index == 5 else (CLIENT + "\n").encode())
