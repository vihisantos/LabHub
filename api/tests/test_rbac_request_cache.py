"""Request-scoped cache tests for the RBAC resolver.

The cache must deduplicate repeated lookups inside one HTTP request while
never carrying authorization state into a later request.
"""
import importlib
import sys
from pathlib import Path

import pytest
from flask import Flask

API_DIR = Path(__file__).resolve().parents[1]
if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))


class FakeResponse:
    ok = True

    def __init__(self, payload):
        self.payload = payload

    def json(self):
        return self.payload


class FakeRequests:
    def __init__(self):
        self.calls = []
        self.payloads = {
            "/memberships": [{
                "id": "membership-1",
                "role_id": "role-1",
                "status": "active",
            }],
            "/role_permissions": [
                {"action": "ticket.view", "scope": "workspace"},
                {"action": "ticket.edit", "scope": "workspace"},
            ],
            "/membership_overrides": [],
        }

    def get(self, url, **kwargs):
        self.calls.append(url)
        for suffix, payload in self.payloads.items():
            if suffix in url:
                return FakeResponse(payload)
        raise AssertionError(f"unexpected request: {url}")

    def count(self, suffix):
        return sum(suffix in url for url in self.calls)


@pytest.fixture
def resolver(monkeypatch):
    module = importlib.import_module("core.security.rbac")
    fake = FakeRequests()
    monkeypatch.setattr(module, "requests", fake)
    monkeypatch.setattr(module, "_SUPABASE_URL", "https://test.supabase.co")
    monkeypatch.setattr(module, "_SUPABASE_SERVICE_KEY", "test-service-key")
    return module, fake, Flask(__name__)


def test_reuses_membership_permissions_and_overrides_within_request(resolver):
    module, fake, app = resolver
    profile = {"id": "user-1", "is_super_admin": False}

    with app.test_request_context("/first"):
        assert module.rbac_can(profile, "workspace-1", "ticket.view") is True
        assert module.rbac_can(profile, "workspace-1", "ticket.edit") is True

    assert fake.count("/memberships") == 1
    assert fake.count("/role_permissions") == 1
    assert fake.count("/membership_overrides") == 1


def test_authorization_cache_does_not_cross_request_boundaries(resolver):
    module, fake, app = resolver
    profile = {"id": "user-1", "is_super_admin": False}

    with app.test_request_context("/first"):
        assert module.rbac_can(profile, "workspace-1", "ticket.view") is True

    with app.test_request_context("/second"):
        assert module.rbac_can(profile, "workspace-1", "ticket.view") is True

    assert fake.count("/memberships") == 2
    assert fake.count("/role_permissions") == 2
    assert fake.count("/membership_overrides") == 2
