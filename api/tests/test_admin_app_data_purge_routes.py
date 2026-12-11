import logging

import pytest
from flask import Flask, g, jsonify, request

from modules.admin.app_data_purge_routes import register_admin_app_data_purge_routes


class FakeResponse:
    def __init__(self, payload=None, status_code=200, text="upstream response"):
        self.payload = payload or {}
        self.status_code = status_code
        self.text = text

    def json(self):
        return self.payload


@pytest.fixture
def route_context():
    app = Flask(__name__)
    @app.before_request
    def bind_authenticated_context():
        g.workspace_id = "workspace-authenticated"
        g.user_id = "user-authenticated"
        g.user = {"name": "Admin Test"}

    state = {
        "manager_error": None,
        "configured": True,
        "validation": ("tv", None),
        "rpc_response": FakeResponse({
            "backupId": "backup-1",
            "backupExpiresAt": "2030-01-01T00:00:00Z",
            "deleted": {"tv_events": 4},
            "totalDeleted": 4,
            "auditId": "audit-1",
        }),
        "rpc_calls": [],
        "workspace_id": "workspace-authenticated",
        "user_id": "user-authenticated",
        "user": {"name": "Admin Test"},
        "rpc_error": None,
    }

    def passthrough(fn):
        return fn

    def rpc(name, payload):
        state["rpc_calls"].append((name, payload))
        if state["rpc_error"]:
            raise state["rpc_error"]
        return state["rpc_response"]

    handlers = register_admin_app_data_purge_routes(
        route_once=lambda rule, **options: app.route(rule, **options),
        require_auth=passthrough,
        require_workspace=passthrough,
        require_module_auth=lambda module: passthrough,
        require_action_rbac=lambda action, scope: passthrough,
        jsonify=jsonify,
        logger=logging.getLogger("test.admin.app_data_purge"),
        request=request,
        g=g,
        require_workspace_app_manager=lambda: state["manager_error"],
        supabase_configured=lambda: state["configured"],
        supabase_unavailable=lambda: (jsonify({"error": "Supabase não configurado"}), 503),
        validate_app_id=lambda: state["validation"],
        actor_name=lambda actor: actor.get("name") or actor.get("email") or "",
        rpc=rpc,
        build_rpc_payload=lambda workspace_id, user_id, name, max_rows, max_bytes: {
            "p_workspace": workspace_id,
            "p_actor_id": user_id,
            "p_actor_name": name,
            "p_max_rows": max_rows,
            "p_max_bytes": max_bytes,
        },
        build_response_payload=lambda app_id, data: {
            "ok": True,
            "appId": app_id,
            "backupId": data.get("backupId"),
            "backupExpiresAt": data.get("backupExpiresAt"),
            "deleted": data.get("deleted") or {},
            "totalDeleted": int(data.get("totalDeleted") or 0),
            "auditId": data.get("auditId"),
        },
        error_response=lambda message: (
            {"error": "Não foi possível concluir a limpeza. Nenhum dado foi removido."},
            500,
        ),
        max_rows=50000,
        max_bytes=32 * 1024 * 1024,
    )
    return app.test_client(), state, handlers


def test_purges_only_authenticated_workspace(route_context):
    client, state, handlers = route_context

    response = client.post("/api/admin/app-data/purge", json={"appId": "tv"})

    assert response.status_code == 200
    assert response.get_json()["totalDeleted"] == 4
    assert state["rpc_calls"] == [(
        "purge_tv_app_data",
        {
            "p_workspace": "workspace-authenticated",
            "p_actor_id": "user-authenticated",
            "p_actor_name": "Admin Test",
            "p_max_rows": 50000,
            "p_max_bytes": 32 * 1024 * 1024,
        },
    )]
    assert handlers["admin_app_data_purge"] is not None


def test_manager_gate_stops_before_supabase_or_rpc(route_context):
    client, state, _ = route_context
    state["manager_error"] = ({"error": "forbidden"}, 403)

    response = client.post("/api/admin/app-data/purge", json={"appId": "tv"})

    assert response.status_code == 403
    assert state["rpc_calls"] == []


def test_returns_503_when_supabase_is_not_configured(route_context):
    client, state, _ = route_context
    state["configured"] = False

    response = client.post("/api/admin/app-data/purge", json={"appId": "tv"})

    assert response.status_code == 503
    assert response.get_json() == {"error": "Supabase não configurado"}
    assert state["rpc_calls"] == []


def test_validation_error_stops_before_rpc(route_context):
    client, state, _ = route_context
    state["validation"] = (None, ({"error": "appId inválido"}, 400))

    response = client.post("/api/admin/app-data/purge", json={"appId": "other"})

    assert response.status_code == 400
    assert state["rpc_calls"] == []


def test_maps_rpc_failure_to_safe_error(route_context):
    client, state, _ = route_context
    state["rpc_response"] = FakeResponse(
        {"internal": "secret"}, status_code=413, text="APP_DATA_BACKUP_TOO_LARGE"
    )

    response = client.post("/api/admin/app-data/purge", json={"appId": "tv"})

    assert response.status_code == 500
    assert "secret" not in response.get_data(as_text=True)


def test_maps_unexpected_exception_to_500(route_context):
    client, state, _ = route_context
    state["rpc_error"] = RuntimeError("upstream unavailable")

    response = client.post("/api/admin/app-data/purge", json={"appId": "tv"})

    assert response.status_code == 500
    assert response.get_json() == {"error": "Erro interno"}
