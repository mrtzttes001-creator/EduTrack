#!/usr/bin/env python3
import contextlib
import io
import json
import os
import pathlib
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "scripts"))
from importlib import import_module

normalizer = import_module("normalize-gcp-service-account")


def valid_account():
    return {
        "type": "service_account",
        "project_id": "edutrack-13bae",
        "private_key_id": "synthetic-test-key-id",
        "private_key": "-----BEGIN PRIVATE KEY-----\nQUJDREVGRw==\n-----END PRIVATE KEY-----\n",
        "client_email": "synthetic-deployer@edutrack-13bae.iam.gserviceaccount.com",
        "token_uri": "https://oauth2.googleapis.com/token",
    }


class NormalizeFirebaseCredentialTests(unittest.TestCase):
    def test_accepts_valid_json_with_escaped_pem_newlines(self):
        parsed = normalizer.parse_service_account(json.dumps(valid_account()))
        self.assertEqual(parsed["project_id"], "edutrack-13bae")
        self.assertTrue(parsed["private_key"].startswith("-----BEGIN PRIVATE KEY-----\n"))

    def test_repairs_literal_newlines_and_indentation_inside_private_key(self):
        raw = json.dumps(valid_account()).replace("\\n", "\n")
        raw = raw.replace("\nQUJDREVGRw==", "\n    QUJDREVGRw==")
        parsed = normalizer.parse_service_account(raw)
        self.assertEqual(
            parsed["private_key"],
            "-----BEGIN PRIVATE KEY-----\nQUJDREVGRw==\n-----END PRIVATE KEY-----\n",
        )

    def test_repairs_raw_newlines_in_other_json_string_fields(self):
        account = valid_account()
        account["description"] = "first line\nsecond line"
        raw = json.dumps(account).replace("\\n", "\n")
        parsed = normalizer.parse_service_account(raw)
        self.assertEqual(parsed["description"], "first line\nsecond line")

    def test_main_writes_minified_normalized_json_output_and_masks_it(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            output_path = pathlib.Path(temp_dir) / "github-output.txt"
            with mock.patch.dict(
                os.environ,
                {
                    "FIREBASE_SERVICE_ACCOUNT": json.dumps(valid_account()),
                    "GITHUB_OUTPUT": str(output_path),
                },
            ):
                captured = io.StringIO()
                with contextlib.redirect_stdout(captured):
                    result = normalizer.main()

            self.assertEqual(result, 0)
            self.assertIn("::add-mask::", captured.getvalue())
            output_line = output_path.read_text(encoding="utf-8").strip()
            name, value = output_line.split("=", 1)
            self.assertEqual(name, "credentials_json")
            self.assertEqual(json.loads(value)["project_id"], "edutrack-13bae")

    def test_rejects_credentials_from_another_project(self):
        account = valid_account()
        account["project_id"] = "another-project"
        with self.assertRaisesRegex(ValueError, "unexpected Google Cloud project"):
            normalizer.parse_service_account(json.dumps(account))

    def test_rejects_invalid_json_outside_private_key(self):
        raw = json.dumps(valid_account()).replace('"project_id": "edutrack-13bae"', '"project_id": ')
        with self.assertRaises(json.JSONDecodeError):
            normalizer.parse_service_account(raw)


if __name__ == "__main__":
    unittest.main(verbosity=2)
