#!/usr/bin/env python3
"""Validate and normalize a Firebase Google service-account JSON secret."""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path
import re


def escape_raw_newlines_in_private_key(raw: str) -> str:
    marker = re.search(r'"private_key"\s*:', raw)
    if not marker:
        raise ValueError("The service-account JSON has no private_key field.")

    opening = raw.find('"', marker.end())
    if opening < 0:
        raise ValueError("The private_key field is not a JSON string.")

    index = opening + 1
    escaped = False
    normalized: list[str] = []
    closing = -1

    while index < len(raw):
        char = raw[index]
        if char == '"' and not escaped:
            closing = index
            break
        if char == "\\" and not escaped:
            normalized.append(char)
            escaped = True
            index += 1
            continue
        if char in ("\n", "\r"):
            if char == "\r" and index + 1 < len(raw) and raw[index + 1] == "\n":
                index += 1
            normalized.append("\\n")
            escaped = False
            index += 1
            continue
        normalized.append(char)
        escaped = False
        index += 1

    if closing < 0:
        raise ValueError("The private_key JSON string is not terminated.")

    return raw[: opening + 1] + "".join(normalized) + raw[closing:]


def parse_service_account(raw: str) -> dict:
    raw = raw.lstrip("\ufeff").strip()
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        # Escape only literal PEM line breaks inside private_key. The rest of
        # the JSON document remains subject to the normal strict JSON parser.
        data = json.loads(escape_raw_newlines_in_private_key(raw))

    if not isinstance(data, dict):
        raise ValueError("The credential must be a JSON object.")
    if data.get("type") != "service_account":
        raise ValueError("The credential type must be service_account.")
    if data.get("project_id") != "edutrack-13bae":
        raise ValueError("The service account belongs to an unexpected Google Cloud project.")
    if not isinstance(data.get("client_email"), str) or not data["client_email"].endswith(".iam.gserviceaccount.com"):
        raise ValueError("The service-account client_email is missing or invalid.")
    private_key = data.get("private_key")
    if not isinstance(private_key, str) or "-----BEGIN " not in private_key or "PRIVATE KEY-----" not in private_key or "-----END " not in private_key:
        raise ValueError("The service-account private_key is missing or malformed.")
    # Indentation around PEM lines is insignificant; strip it so pasted
    # multiline secrets become a valid key for OpenSSL/Google authentication.
    private_key = "\\n".join(line.strip() for line in private_key.splitlines())
    if not private_key.startswith("-----BEGIN ") or not private_key.endswith("-----END PRIVATE KEY-----"):
        raise ValueError("The service-account private_key PEM boundaries are invalid.")
    data["private_key"] = private_key + "\\n"
    if not isinstance(data.get("private_key_id"), str) or not data["private_key_id"]:
        raise ValueError("The service-account private_key_id is missing.")
    if not isinstance(data.get("token_uri"), str) or not data["token_uri"].startswith("https://"):
        raise ValueError("The service-account token_uri is missing or invalid.")
    return data


def main() -> int:
    raw = os.environ.get("FIREBASE_SERVICE_ACCOUNT", "")
    if not raw.strip():
        print("::error::Missing GitHub Actions secret FIREBASE_SERVICE_ACCOUNT_EDUTRACK_13BAE.")
        return 1

    try:
        data = parse_service_account(raw)
    except (ValueError, json.JSONDecodeError) as error:
        print(f"::error::Firebase deployment credential is invalid: {error}")
        return 1

    output_path = Path(os.environ.get("RUNNER_TEMP", "/tmp")) / "edutrack-firebase-service-account.json"
    output_path.write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
    output_path.chmod(0o600)

    github_env = os.environ.get("GITHUB_ENV")
    if not github_env:
        print("::error::GITHUB_ENV is unavailable; cannot pass the validated credential file to the auth step.")
        output_path.unlink(missing_ok=True)
        return 1
    with open(github_env, "a", encoding="utf-8") as env_file:
        env_file.write(f"FIREBASE_CREDENTIALS_FILE={output_path}\n")

    print("Firebase service-account JSON validated and prepared securely.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
