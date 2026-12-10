import logging

import pytest
from flask import Flask, jsonify

from modules.admin.app_data_describe_routes import register_admin_app_data_describe_routes


class FakeResponse:
    def __init__(self, payload=None, status_code=200):
        self.payload = payload or {}
        self.status_code = status_code
        self.text = "upstream response"

    def json(self):
        return self.payload


@pytest.fixture
def route_context():
    app = Flask(__name__)
    state = {
        "manager_error": None,
        "configured": True,
        "validation": ("tv", None),
        "rpc_response": FakeResponse({"tables": {"tv_events": 4}, "total": 4}),
        "rpc_calls": [],
        "workspace_id": "workspace-authenticated",
        "rpc_error": None,
    }

    def passthrough(fn):
        return fn

    def rpc(name, payload):
        state["rpc_calls"].append((name, payload))
        if state["rpc_error"]:
            raise state["rpc_error"]
        return state["rpc_response"]

    handlers = register_admin_app_data_describe_routes(
        route_once=lambda rule, **options: app.route(rule, **options),
        require_auth=passthrough,
        require_workspace=passthrough,
        require_module_auth=lambda module: passthrough,
        require_action_rbac=lambda action, scope: passthrough,
        jsonify=jsonify,
        logger=logging.getLogger("test.admin.app_data_describe"),
        require_workspace_app_manager=lambda: state["manager_error"],
        supabase_configured=lambda: state["configured"],
        supabase_unavailable=lambda: (jsonify({"error": "Supabase não configurado"}), 503),
        validate_app_id=lambda: state["validation"],
        rpc=rpc,
        build_rpc_payload=lambda workspace_id: {"p_workspace": workspace_id},
        build_response_payload=lambda app_id, workspace_id, data: {
            "ok": True,
            "appId": app_id,
            "workspaceId": workspace_id,
            "tables": data.get("tables") or {},
            "total": data.get("total", 0),
        },
        get_workspace_id=lambda: state["workspace_id"],
    )
    return app.test_client(), state, handlers


def test_returns_counts_for_authenticated_workspace(route_context):
    client, state, handlers = route_context
    response = client.post("/api/admin/app-data/describe", json={"appId": "tv"})

    assert response.status_code == 200
    assert response.get_json() == {
        "ok": True,
        "appId": "tv",
        "workspaceId": "workspace-authenticated",
        "tables": {"tv_events": 4},
        "total": 4,
    }
    assert state["rpc_calls"] == [
        ("describe_tv_app_data", {"p_workspace": "workspace-authenticated"})
    ]
    assert handlers["admin_app_data_describe"] is not None


def test_manager_gate_stops_before_supabase_or_rpc(route_context):
    client, state, _ = route_context
    state["manager_error"] = (jsonify({"error": "forbidden"}), 403)

    response = client.post("/api/admin/app-data/describe", json={"appId": "tv"})

    assert response.status_code == 403
    assert state["rpc_calls"] == []


def test_returns_503_when_supabase_is_not_configured(route_context):
    client, state, _ = route_context
    state["configured"] = False

    response = client.post("/api/admin/app-data/describe", json={"appId": "tv"})

    assert response.status_code == 503
    assert response.get_json() == {"error": "Supabase não configurado"}
    assert state["rpc_calls"] == []


def test_returns_validation_error_without_calling_rpc(route_context):
    client, state, _ = route_context
    state["validation"] = (None, (jsonify({"error": "appId inválido"}), 400))

    response = client.post("/api/admin/app-data/describe", json={"appId": "other"})

    assert response.status_code == 400
    assert state["rpc_calls"] == []


def test_maps_rpc_failure_to_502(route_context):
    client, state, _ = route_context
    state["rpc_response"] = FakeResponse(status_code=500)

    response = client.post("/api/admin/app-data/describe", json={"appId": "tv"})

    assert response.status_code == 502
    assert response.get_json() == {"error": "Não foi possível calcular as contagens"}


def test_maps_unexpected_exception_to_500(route_context):
    client, state, _ = route_context
    state["rpc_error"] = RuntimeError("upstream unavailable")

    response = client.post("/api/admin/app-data/describe", json={"appId": "tv"})

    assert response.status_code == 500
    assert response.get_json() == {"error": "Erro interno"}
