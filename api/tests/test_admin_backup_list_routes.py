"""Focused contract tests for the extracted read-only Admin backup route."""

import logging
from datetime import datetime, timezone

import pytest
from flask import Flask, jsonify

from modules.admin.backup_list_routes import register_admin_backup_list_routes


class FakeResponse:
    def __init__(self, payload, ok=True):
        self.payload = payload
        self.ok = ok

    def json(self):
        return self.payload


class FakeRequests:
    def __init__(self, response=None, error=None):
        self.response = response or FakeResponse([])
        self.error = error
        self.calls = []

    def get(self, url, **kwargs):
        self.calls.append((url, kwargs))
        if self.error:
            raise self.error
        return self.response


class FixedDateTime:
    @classmethod
    def now(cls, tz=None):
        return datetime(2026, 12, 10, 12, 0, tzinfo=timezone.utc)


@pytest.fixture
def route_context():
    app = Flask(__name__)
    state = {
        "requests": FakeRequests(),
        "supabase": True,
        "admin_error": None,
    }

    def passthrough(fn):
        return fn

    handlers = register_admin_backup_list_routes(
        route_once=lambda rule, **options: app.route(rule, **options),
        require_auth=passthrough,
        jsonify=jsonify,
        logger=logging.getLogger("test.admin.backups"),
        require_super_admin=lambda: state["admin_error"],
        require_supabase=lambda: state["supabase"],
        get_requests=lambda: state["requests"],
        supabase_url="https://test.supabase.co",
        supabase_headers=lambda: {"apikey": "test-key"},
        datetime=FixedDateTime,
        timezone=timezone,
    )
    return app.test_client(), state, handlers


def test_lists_only_non_expired_backups_with_existing_contract(route_context):
    client, state, handlers = route_context
    expected = [{"id": "backup-1"}, {"id": "backup-2"}]
    state["requests"].response = FakeResponse(expected)

    response = client.get("/api/admin/backups")

    assert response.status_code == 200
    assert response.get_json() == {"backups": expected}
    assert len(state["requests"].calls) == 1
    url, kwargs = state["requests"].calls[0]
    assert url == (
        "https://test.supabase.co/rest/v1/workspace_backups"
        "?expires_at=gt.2026-12-10T12:00:00+00:00"
        "&select=*&order=created_at.desc"
    )
    assert kwargs == {"headers": {"apikey": "test-key"}, "timeout": 15}
    assert handlers["admin_backups_list"] is not None


def test_rejects_non_super_admin_before_querying_supabase(route_context):
    client, state, _ = route_context
    state["admin_error"] = ({"error": "forbidden"}, 403)

    response = client.get("/api/admin/backups")

    assert response.status_code == 403
    assert state["requests"].calls == []


def test_returns_503_when_supabase_is_unavailable(route_context):
    client, state, _ = route_context
    state["supabase"] = False

    response = client.get("/api/admin/backups")

    assert response.status_code == 503
    assert response.get_json() == {"error": "Supabase não configurado"}
    assert state["requests"].calls == []


def test_maps_upstream_failure_to_502(route_context):
    client, state, _ = route_context
    state["requests"].response = FakeResponse([], ok=False)

    response = client.get("/api/admin/backups")

    assert response.status_code == 502
    assert response.get_json() == {"error": "Erro ao buscar backups"}


def test_maps_unexpected_exception_to_500(route_context):
    client, state, _ = route_context
    state["requests"].error = RuntimeError("upstream unavailable")

    response = client.get("/api/admin/backups")

    assert response.status_code == 500
    assert response.get_json() == {"error": "Erro interno"}
