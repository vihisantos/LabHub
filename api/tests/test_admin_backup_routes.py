"""Contract tests for the extracted mutating Admin backup routes."""

import logging
from datetime import datetime, timezone

import pytest
from flask import Flask, g, jsonify

from modules.admin.backup_routes import register_admin_backup_routes


class FakeResponse:
    def __init__(self, payload=None, ok=True):
        self.payload = payload if payload is not None else []
        self.ok = ok

    def json(self):
        return self.payload


class FakeRequests:
    def __init__(self, responses=None, error=None):
        self.responses = list(responses or [])
        self.error = error
        self.calls = []

    def _call(self, method, url, **kwargs):
        self.calls.append((method, url, kwargs))
        if self.error:
            raise self.error
        return self.responses.pop(0) if self.responses else FakeResponse()

    def get(self, url, **kwargs):
        return self._call("GET", url, **kwargs)

    def post(self, url, **kwargs):
        return self._call("POST", url, **kwargs)

    def delete(self, url, **kwargs):
        return self._call("DELETE", url, **kwargs)


class FixedDateTime:
    @classmethod
    def now(cls, tz=None):
        return datetime(2026, 12, 10, 12, 0, tzinfo=timezone.utc)


@pytest.fixture
def route_context():
    flask_app = Flask(__name__)
    state = {
        "requests": FakeRequests(),
        "admin_error": None,
        "supabase": True,
        "valid_backup": True,
        "valid_workspace": True,
        "valid_data": True,
        "expired": False,
    }

    @flask_app.before_request
    def set_user():
        g.user = {"id": "admin-1", "name": "Admin"}
        g.user_id = "admin-1"

    def passthrough(fn):
        return fn

    handlers = register_admin_backup_routes(
        route_once=lambda rule, **options: flask_app.route(rule, **options),
        require_auth=passthrough,
        require_action_rbac=lambda *args, **kwargs: passthrough,
        require_super_admin=lambda: (jsonify({"error": "forbidden"}), 403) if state["admin_error"] else None,
        require_supabase=lambda: state["supabase"],
        jsonify=jsonify,
        get_requests=lambda: state["requests"],
        supabase_url="https://test.supabase.co",
        supabase_headers=lambda: {"apikey": "test-key"},
        quote=lambda value: value,
        datetime=FixedDateTime,
        timedelta=__import__("datetime").timedelta,
        timezone=timezone,
        logger=logging.getLogger("test.admin.backups"),
        g=g,
        is_valid_backup_id=lambda value: state["valid_backup"],
        is_valid_admin_uuid=lambda value: state["valid_workspace"],
        is_valid_workspace_backup_data=lambda value: state["valid_data"],
        is_backup_expired=lambda value, now: state["expired"],
        actor_display_name=lambda user: user.get("name", ""),
        build_workspace_backup_payload=lambda **kwargs: kwargs,
        build_workspace_audit_payload=lambda **kwargs: kwargs,
        backup_ttl_days=2,
    )
    return flask_app.test_client(), state, handlers


def test_prune_preserves_global_authorization_and_request_contract(route_context):
    client, state, handlers = route_context
    state["requests"].responses = [FakeResponse()]

    response = client.post("/api/admin/backups/prune")

    assert response.status_code == 200
    assert response.get_json() == {"ok": True}
    method, url, kwargs = state["requests"].calls[0]
    assert method == "DELETE"
    assert url.startswith("https://test.supabase.co/rest/v1/workspace_backups?expires_at=lt.")
    assert kwargs == {"headers": {"apikey": "test-key"}, "timeout": 15}
    assert handlers["admin_backups_prune"] is not None


def test_backup_mutations_reject_non_super_admin_before_database_access(route_context):
    client, state, _ = route_context
    state["admin_error"] = True

    responses = [
        client.post("/api/admin/backups/prune"),
        client.post("/api/admin/backups/backup-1/restore"),
        client.delete("/api/admin/backups/backup-1"),
        client.post("/api/admin/workspaces/12345678-1234-1234-1234-123456789012/delete"),
    ]

    assert [response.status_code for response in responses] == [403, 403, 403, 403]
    assert state["requests"].calls == []


def test_mutations_return_503_when_supabase_is_unavailable(route_context):
    client, state, _ = route_context
    state["supabase"] = False

    responses = [
        client.post("/api/admin/backups/prune"),
        client.post("/api/admin/backups/backup-1/restore"),
        client.delete("/api/admin/backups/backup-1"),
        client.post("/api/admin/workspaces/12345678-1234-1234-1234-123456789012/delete"),
    ]

    assert [response.status_code for response in responses] == [503, 503, 503, 503]
    assert state["requests"].calls == []


@pytest.mark.parametrize(
    "method,path",
    [
        ("post", "/api/admin/backups/invalid/restore"),
        ("delete", "/api/admin/backups/invalid"),
    ],
)
def test_backup_routes_validate_ids_before_database_access(route_context, method, path):
    client, state, _ = route_context
    state["valid_backup"] = False

    response = getattr(client, method)(path)

    assert response.status_code == 400
    assert response.get_json() == {"error": "ID de backup inválido"}
    assert state["requests"].calls == []


def test_restore_rejects_expired_backup_without_mutating_workspace(route_context):
    client, state, _ = route_context
    state["expired"] = True
    state["requests"].responses = [FakeResponse([{
        "expires_at": "2026-12-01T00:00:00+00:00",
        "workspace_data": {"id": "workspace-1", "name": "Piracicaba"},
    }])]

    response = client.post("/api/admin/backups/backup-1/restore")

    assert response.status_code == 410
    assert response.get_json() == {"error": "Backup expirado"}
    assert [call[0] for call in state["requests"].calls] == ["GET"]


def test_restore_rejects_invalid_backup_payload(route_context):
    client, state, _ = route_context
    state["valid_data"] = False
    state["requests"].responses = [FakeResponse([{
        "expires_at": "2026-12-20T00:00:00+00:00",
        "workspace_data": {},
    }])]

    response = client.post("/api/admin/backups/backup-1/restore")

    assert response.status_code == 422
    assert [call[0] for call in state["requests"].calls] == ["GET"]


def test_restore_upserts_audits_and_consumes_backup_in_order(route_context):
    client, state, _ = route_context
    workspace = {"id": "workspace-1", "name": "Piracicaba"}
    state["requests"].responses = [
        FakeResponse([{"expires_at": "2026-12-20T00:00:00+00:00", "workspace_data": workspace}]),
        FakeResponse(),
        FakeResponse(),
        FakeResponse(),
    ]

    response = client.post("/api/admin/backups/backup-1/restore")

    assert response.status_code == 200
    assert response.get_json() == {"ok": True, "workspace_id": "workspace-1"}
    assert [call[0] for call in state["requests"].calls] == ["GET", "POST", "POST", "DELETE"]
    assert state["requests"].calls[1][2]["json"] == workspace
    assert state["requests"].calls[2][2]["json"] == {
        "action": "restore",
        "workspace_id": "workspace-1",
        "workspace_name": "Piracicaba",
        "actor_id": "admin-1",
        "actor_name": "Admin",
    }


def test_delete_backup_maps_upstream_failure_to_502(route_context):
    client, state, _ = route_context
    state["requests"].responses = [FakeResponse(ok=False)]

    response = client.delete("/api/admin/backups/backup-1")

    assert response.status_code == 502
    assert response.get_json() == {"error": "Erro ao excluir backup"}


def test_workspace_delete_creates_backup_before_delete_and_audits(route_context):
    client, state, _ = route_context
    workspace = {"id": "12345678-1234-1234-1234-123456789012", "name": "Piracicaba"}
    state["requests"].responses = [
        FakeResponse([workspace]),
        FakeResponse(),
        FakeResponse(),
        FakeResponse(),
        FakeResponse(),
    ]

    response = client.post(f"/api/admin/workspaces/{workspace['id']}/delete")

    assert response.status_code == 200
    assert response.get_json() == {"ok": True, "backup_name": "Piracicaba"}
    assert [call[0] for call in state["requests"].calls] == ["GET", "POST", "DELETE", "POST", "DELETE"]
    assert state["requests"].calls[1][2]["json"]["workspace_data"] == workspace
    assert state["requests"].calls[3][2]["json"]["action"] == "delete"


def test_workspace_delete_does_not_delete_workspace_when_backup_creation_fails(route_context):
    client, state, _ = route_context
    workspace = {"id": "12345678-1234-1234-1234-123456789012", "name": "Piracicaba"}
    state["requests"].responses = [FakeResponse([workspace]), FakeResponse(ok=False)]

    response = client.post(f"/api/admin/workspaces/{workspace['id']}/delete")

    assert response.status_code == 502
    assert response.get_json() == {"error": "Falha ao criar backup"}
    assert [call[0] for call in state["requests"].calls] == ["GET", "POST"]


def test_workspace_delete_rejects_invalid_workspace_id(route_context):
    client, state, _ = route_context
    state["valid_workspace"] = False

    response = client.post("/api/admin/workspaces/not-a-uuid/delete")

    assert response.status_code == 400
    assert state["requests"].calls == []
