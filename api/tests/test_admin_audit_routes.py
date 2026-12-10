"""Focused contract tests for the extracted Admin audit-log route."""

import logging

import pytest
from flask import Flask

from modules.admin.audit_routes import register_admin_audit_routes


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

    def action_decorator(*args, **kwargs):
        return passthrough

    handlers = register_admin_audit_routes(
        route_once=lambda rule, **options: app.route(rule, **options),
        require_auth=passthrough,
        require_action_rbac=action_decorator,
        jsonify=__import__("flask").jsonify,
        logger=logging.getLogger("test.admin.audit"),
        require_super_admin=lambda: state["admin_error"],
        require_supabase=lambda: state["supabase"],
        get_requests=lambda: state["requests"],
        supabase_url="https://test.supabase.co",
        supabase_headers=lambda: {"apikey": "test-key"},
    )
    return app.test_client(), state, handlers


def test_lists_latest_100_audit_logs_with_existing_contract(route_context):
    client, state, handlers = route_context
    expected = [{"id": "log-1"}, {"id": "log-2"}]
    state["requests"].response = FakeResponse(expected)

    response = client.get("/api/admin/audit-logs")

    assert response.status_code == 200
    assert response.get_json() == {"logs": expected}
    assert len(state["requests"].calls) == 1
    url, kwargs = state["requests"].calls[0]
    assert url == (
        "https://test.supabase.co/rest/v1/workspace_audit_logs"
        "?select=*&order=created_at.desc&limit=100"
    )
    assert kwargs == {"headers": {"apikey": "test-key"}, "timeout": 15}
    assert handlers["admin_audit_logs_list"] is not None


def test_rejects_non_super_admin_before_querying_supabase(route_context):
    client, state, _ = route_context
    from flask import jsonify

    state["admin_error"] = (jsonify({"error": "forbidden"}), 403)

    response = client.get("/api/admin/audit-logs")

    assert response.status_code == 403
    assert state["requests"].calls == []


def test_returns_503_when_supabase_is_unavailable(route_context):
    client, state, _ = route_context
    state["supabase"] = False

    response = client.get("/api/admin/audit-logs")

    assert response.status_code == 503
    assert state["requests"].calls == []


def test_maps_upstream_failure_to_502(route_context):
    client, state, _ = route_context
    state["requests"].response = FakeResponse([], ok=False)

    response = client.get("/api/admin/audit-logs")

    assert response.status_code == 502
    assert response.get_json() == {"error": "Erro ao buscar logs"}


def test_maps_unexpected_exception_to_500(route_context):
    client, state, _ = route_context
    state["requests"].error = RuntimeError("upstream unavailable")

    response = client.get("/api/admin/audit-logs")

    assert response.status_code == 500
    assert response.get_json() == {"error": "Erro interno"}
