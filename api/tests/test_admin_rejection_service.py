"""Unit tests for the extracted Admin rejection service helpers."""

import sys
from pathlib import Path

API_ROOT = Path(__file__).resolve().parents[1]
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))

from modules.admin.rejection_service import (
    REJECT_BAN_DURATION,
    REJECTED_STATUS,
    REJECTABLE_STATUS,
    auth_admin_ban,
    log_rejection_audit,
    profiles_patch,
)


class Response:
    def __init__(self, payload=None, *, ok=True, status_code=200, text=""):
        self.payload = payload
        self.ok = ok
        self.status_code = status_code
        self.text = text

    def json(self):
        return self.payload


class Requests:
    def __init__(self):
        self.calls = []
        self.responses = []

    def _call(self, method, url, **kwargs):
        self.calls.append((method, url, kwargs))
        return self.responses.pop(0)

    def get(self, url, **kwargs):
        return self._call("GET", url, **kwargs)

    def put(self, url, **kwargs):
        return self._call("PUT", url, **kwargs)

    def patch(self, url, **kwargs):
        return self._call("PATCH", url, **kwargs)

    def post(self, url, **kwargs):
        return self._call("POST", url, **kwargs)


class Logger:
    def __init__(self):
        self.errors = []
        self.warnings = []

    def error(self, *args):
        self.errors.append(args)

    def warning(self, *args):
        self.warnings.append(args)


def headers():
    return {"apikey": "test-service-key"}


def test_auth_admin_ban_preserves_identity_and_uses_configured_duration():
    client = Requests()
    client.responses.append(Response({"id": "user-1"}))

    result = auth_admin_ban(
        "user-1",
        REJECT_BAN_DURATION,
        requests_client=client,
        supabase_url="https://example.supabase.co",
        supabase_headers=headers,
    )

    method, url, kwargs = client.calls[0]
    assert result.ok
    assert method == "PUT"
    assert url == "https://example.supabase.co/auth/v1/admin/users/user-1"
    assert kwargs["json"] == {"ban_duration": "876000h"}
    assert kwargs["timeout"] == 30
    assert REJECTABLE_STATUS == "pending"
    assert REJECTED_STATUS == "rejected"


def test_profiles_patch_keeps_expected_status_in_atomic_update_filter():
    client = Requests()
    client.responses.append(Response([{"id": "user-1"}]))

    profiles_patch(
        "user-1",
        {"status": REJECTED_STATUS},
        expected_status=REJECTABLE_STATUS,
        requests_client=client,
        supabase_url="https://example.supabase.co",
        supabase_headers=headers,
    )

    method, url, kwargs = client.calls[0]
    assert method == "PATCH"
    assert url == "https://example.supabase.co/rest/v1/profiles"
    assert kwargs["params"] == {
        "id": "eq.user-1",
        "status": "eq.pending",
    }
    assert kwargs["headers"]["Prefer"] == "return=representation"
    assert kwargs["json"] == {"status": "rejected"}


def test_log_rejection_audit_records_actor_workspace_and_previous_status():
    client = Requests()
    client.responses.extend([
        Response([{"workspace_id": "workspace-1"}]),
        Response({}, ok=True),
    ])
    logger = Logger()

    result = log_rejection_audit(
        {"id": "admin-1", "name": "Admin"},
        {"id": "user-1", "name": "User"},
        "pending",
        requests_client=client,
        supabase_url="https://example.supabase.co",
        supabase_headers=headers,
        logger=logger,
    )

    assert result is True
    method, url, kwargs = client.calls[1]
    assert method == "POST"
    assert url == "https://example.supabase.co/rest/v1/app_audit_logs"
    assert kwargs["json"] == {
        "workspace_id": "workspace-1",
        "actor_id": "admin-1",
        "actor_name": "Admin",
        "action": "account_rejected",
        "entity": "user",
        "entity_id": "user-1",
        "entity_label": "User",
        "meta": {
            "prev_status": "pending",
            "new_status": "rejected",
            "auth_disabled": True,
        },
    }


def test_log_rejection_audit_failure_is_non_fatal():
    client = Requests()
    client.responses.extend([
        Response([], ok=True),
        Response(None, ok=False, status_code=503, text="unavailable"),
    ])
    logger = Logger()

    result = log_rejection_audit(
        None,
        {"id": "user-1"},
        "pending",
        requests_client=client,
        supabase_url="https://example.supabase.co",
        supabase_headers=headers,
        logger=logger,
    )

    assert result is False
    assert logger.errors
