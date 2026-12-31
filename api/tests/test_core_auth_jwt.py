"""Cryptographic regression tests for the centralized JWT verifier."""

import base64
import hashlib
import hmac
import importlib.util
import json
import time
from pathlib import Path

import pytest


AUTH_PATH = Path(__file__).resolve().parents[1] / "core" / "security" / "auth.py"
SUPABASE_URL = "https://jwt-test.supabase.co"
JWT_SECRET = "jwt-test-secret-with-enough-entropy-for-unit-tests"


@pytest.fixture()
def auth_module(monkeypatch):
    spec = importlib.util.spec_from_file_location("labhub_core_auth_jwt_test", AUTH_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    monkeypatch.setattr(module, "_SUPABASE_URL", SUPABASE_URL)
    monkeypatch.setattr(module, "_fetch_jwks", lambda: None)
    monkeypatch.setenv("SUPABASE_JWT_SECRET", JWT_SECRET)
    return module


def make_token(payload, alg="HS256", secret=JWT_SECRET):
    header = {"alg": alg, "typ": "JWT"}
    body = {"exp": int(time.time()) + 3600, "iss": f"{SUPABASE_URL}/auth/v1",
            "aud": "authenticated", "sub": "user-1", **payload}

    def encode(value):
        raw = json.dumps(value, separators=(",", ":")).encode()
        return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()

    signing_input = f"{encode(header)}.{encode(body)}"
    signature = hmac.new(secret.encode(), signing_input.encode(), hashlib.sha256).digest()
    encoded_signature = base64.urlsafe_b64encode(signature).rstrip(b"=").decode()
    return f"{signing_input}.{encoded_signature}"


def test_accepts_valid_hs256_supabase_token(auth_module):
    assert auth_module._verify_jwt(make_token({}))["sub"] == "user-1"


def test_rejects_non_hs256_token_even_if_hmac_matches(auth_module):
    token = make_token({}, alg="RS256")
    assert auth_module._verify_jwt(token) is None


def test_rejects_invalid_signature(auth_module):
    token = make_token({})
    parts = token.split(".")
    parts[2] = ("A" if parts[2][0] != "A" else "B") + parts[2][1:]
    assert auth_module._verify_jwt(".".join(parts)) is None


@pytest.mark.parametrize(
    "claims",
    [
        {"exp": int(time.time()) - 10},
        {"iss": "https://attacker.example/auth/v1"},
        {"aud": "anon"},
        {"sub": ""},
    ],
)
def test_rejects_invalid_standard_claims(auth_module, claims):
    assert auth_module._verify_jwt(make_token(claims)) is None
