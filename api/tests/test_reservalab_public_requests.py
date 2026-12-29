"""HTTP-level coverage for the public ReservaLab request endpoints.

These tests exercise the Flask routes and their Supabase boundary without
requiring a live project or weakening any production authorization checks.
"""
import hashlib
import time
from datetime import date, timedelta

import pytest

from _api_loader import load_api


WORKSPACE_A = "11111111-1111-4111-8111-111111111111"
WORKSPACE_B = "22222222-2222-4222-8222-222222222222"
SUPABASE_URL = "https://test.supabase.co"


class FakeResponse:
    def __init__(self, payload, status_code=200, ok=True, text=""):
        self._payload = payload
        self.status_code = status_code
        self.ok = ok
        self.text = text or str(payload)

    def json(self):
        return self._payload


class FakeRequests:
    def __init__(self):
        self.calls = []
        self.handlers = []

    def route(self, method, fragment, response):
        self.handlers.append((method, fragment, response))

    def _request(self, method, url, **kwargs):
        self.calls.append({"method": method, "url": url, "kwargs": kwargs})
        for expected_method, fragment, response in self.handlers:
            if method == expected_method and fragment in url:
                return response
        return FakeResponse([], status_code=404, ok=False)

    def get(self, url, **kwargs):
        return self._request("GET", url, **kwargs)

    def post(self, url, **kwargs):
        return self._request("POST", url, **kwargs)


@pytest.fixture(scope="session")
def root_api():
    return load_api()


@pytest.fixture()
def public_client(root_api, monkeypatch):
    fake = FakeRequests()
    monkeypatch.setattr(root_api, "requests", fake)
    monkeypatch.setattr(root_api, "_SUPABASE_URL", SUPABASE_URL)
    monkeypatch.setattr(root_api, "_SUPABASE_SERVICE_KEY", "test-service-key")
    monkeypatch.setenv("SUPABASE_URL", SUPABASE_URL)
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "test-service-key")
    monkeypatch.setattr(root_api, "_get_client_ip", lambda: "203.0.113.10")
    root_api._rate_limit_store.clear()
    return root_api.app.test_client(), fake, root_api


def _valid_payload(workspace_id=WORKSPACE_A):
    return {
        "workspace_id": workspace_id,
        "requester_name": "Pessoa solicitante",
        "requester_email": "pessoa@example.com",
        "professor": "Professora Teste",
        "assunto": "Aula prática",
        "finalidade": "Atividade de laboratório",
        "observacoes": "",
        "alunos": 25,
        "data": (date.today() + timedelta(days=7)).isoformat(),
        "horario_inicio": "10:00",
        "horario_fim": "11:00",
        "labs": ["LAB01"],
        "form_issued_at_signed": "signed-form",
    }


def test_public_workspaces_filters_disabled_and_empty_units(public_client):
    client, fake, root_api = public_client
    fake.route("GET", "/rest/v1/workspaces", FakeResponse([
        {"id": WORKSPACE_A, "name": "Ativa", "lab_count": 3, "disabled_apps": []},
        {"id": WORKSPACE_B, "name": "Desativada", "lab_count": 4, "disabled_apps": ["reservelab"]},
        {"id": "33333333-3333-4333-8333-333333333333", "name": "Sem labs", "lab_count": 0, "disabled_apps": []},
    ]))

    response = client.get("/api/public/reservalab/workspaces")

    assert response.status_code == 200
    assert response.get_json()["workspaces"] == [
        {"id": WORKSPACE_A, "name": "Ativa", "lab_count": 3}
    ]


def test_public_context_rejects_invalid_missing_and_disabled_workspace(public_client):
    client, fake, root_api = public_client
    assert client.get("/api/public/reservalab/context?workspace_id=invalid").status_code == 400

    fake.route("GET", "/rest/v1/workspaces?id=eq." + WORKSPACE_A,
               FakeResponse([]))
    assert client.get(
        f"/api/public/reservalab/context?workspace_id={WORKSPACE_A}"
    ).status_code == 404

    fake.route("GET", "/rest/v1/workspaces?id=eq." + WORKSPACE_B,
               FakeResponse([{"id": WORKSPACE_B, "name": "Off", "lab_count": 4,
                              "disabled_apps": ["reservelab"]}]))
    assert client.get(
        f"/api/public/reservalab/context?workspace_id={WORKSPACE_B}"
    ).status_code == 403


def test_public_context_returns_signed_form_context(public_client, monkeypatch):
    client, fake, root_api = public_client
    fake.route("GET", "/rest/v1/workspaces?id=eq." + WORKSPACE_A,
               FakeResponse([{"id": WORKSPACE_A, "name": "Unidade A",
                              "lab_count": 3, "disabled_apps": []}]))
    # The route's signing function remains under test; only its clock-bound
    # signature is replaced so this test is independent of deployment secrets.
    monkeypatch.setattr(root_api, "_sign_form_issued",
                        lambda workspace_id, issued: f"signed:{workspace_id}:{issued}")
    response = client.get(
        f"/api/public/reservalab/context?workspace_id={WORKSPACE_A}"
    )

    assert response.status_code == 200
    payload = response.get_json()
    assert payload["workspace"]["id"] == WORKSPACE_A
    assert payload["workspace"]["lab_count"] == 3
    assert payload["form_issued_at_signed"].startswith(f"signed:{WORKSPACE_A}:")


@pytest.mark.parametrize("payload,expected", [
    ({"workspace_id": "invalid"}, 400),
    ({"workspace_id": WORKSPACE_A, "website": "bot-filled"}, 200),
])
def test_public_create_rejects_bad_workspace_and_silently_accepts_honeypot(
    public_client, payload, expected
):
    client, _fake, _root_api = public_client
    response = client.post("/api/public/reservalab/requests", json=payload)
    assert response.status_code == expected


def test_public_create_rejects_too_fast_form_and_rate_limit(public_client, monkeypatch):
    client, _fake, root_api = public_client
    monkeypatch.setattr(root_api, "_verify_form_issued",
                        lambda workspace_id, signed: time.time())
    too_fast = _valid_payload()
    assert client.post("/api/public/reservalab/requests", json=too_fast).status_code == 400

    monkeypatch.setattr(root_api, "_verify_form_issued",
                        lambda workspace_id, signed: time.time() - 3)
    monkeypatch.setattr(root_api, "_check_rate_limit",
                        lambda *args, **kwargs: False)
    limited = _valid_payload()
    assert client.post("/api/public/reservalab/requests", json=limited).status_code == 429


def test_public_create_validates_fields_workspace_and_lab_count(public_client, monkeypatch):
    client, fake, root_api = public_client
    monkeypatch.setattr(root_api, "_verify_form_issued",
                        lambda workspace_id, signed: time.time() - 3)
    monkeypatch.setattr(root_api, "_check_rate_limit",
                        lambda *args, **kwargs: True)
    fake.route("GET", "/rest/v1/workspaces?id=eq." + WORKSPACE_A,
               FakeResponse([{"id": WORKSPACE_A, "lab_count": 2,
                              "disabled_apps": []}]))

    invalid = _valid_payload()
    for bad_email in (
        "not-an-email",
        ".leading@example.com",
        "double..dot@example.com",
        "person@-example.com",
        "person@example..com",
        ("!" * 250) + "@example.com",
    ):
        invalid["requester_email"] = bad_email
        assert client.post(
            "/api/public/reservalab/requests", json=invalid
        ).status_code == 400

    unavailable_lab = _valid_payload()
    unavailable_lab["labs"] = ["LAB03"]
    assert client.post(
        "/api/public/reservalab/requests", json=unavailable_lab
    ).status_code == 400

    fake.route("GET", "/rest/v1/workspaces?id=eq." + WORKSPACE_B,
               FakeResponse([{"id": WORKSPACE_B, "lab_count": 2,
                              "disabled_apps": ["reservelab"]}]))
    disabled = _valid_payload(WORKSPACE_B)
    assert client.post("/api/public/reservalab/requests", json=disabled).status_code == 403


def test_public_create_stores_only_tracking_hash_and_returns_raw_token_once(
    public_client, monkeypatch
):
    client, fake, root_api = public_client
    monkeypatch.setattr(root_api, "_verify_form_issued",
                        lambda workspace_id, signed: time.time() - 3)
    monkeypatch.setattr(root_api, "_check_rate_limit",
                        lambda *args, **kwargs: True)
    fake.route("GET", "/rest/v1/workspaces?id=eq." + WORKSPACE_A,
               FakeResponse([{"id": WORKSPACE_A, "lab_count": 2,
                              "disabled_apps": []}]))
    fake.route("POST", "/rest/v1/lab_reservation_requests",
               FakeResponse([{"id": "request-1"}], status_code=201))

    response = client.post("/api/public/reservalab/requests", json=_valid_payload())

    assert response.status_code == 201
    result = response.get_json()
    token = result["tracking_token"]
    assert len(token) >= 32
    insert = next(call for call in fake.calls
                  if call["method"] == "POST"
                  and "lab_reservation_requests" in call["url"])
    stored = insert["kwargs"]["json"]
    assert stored["tracking_token_hash"] == hashlib.sha256(token.encode()).hexdigest()
    assert "tracking_token" not in stored
    assert stored["workspace_id"] == WORKSPACE_A
    assert stored["status"] == "pendente"


def test_authenticated_public_request_uses_verified_session_owner_not_body(public_client, monkeypatch):
    client, fake, root_api = public_client
    monkeypatch.setattr(root_api, "_verify_form_issued",
                        lambda workspace_id, signed: time.time() - 3)
    monkeypatch.setattr(root_api, "_check_rate_limit",
                        lambda *args, **kwargs: True)
    monkeypatch.setattr(root_api, "_get_token_from_request", lambda: "verified-session")
    monkeypatch.setattr(root_api, "_verify_jwt", lambda token: {"sub": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"})
    fake.route("GET", "/rest/v1/workspaces?id=eq." + WORKSPACE_A,
               FakeResponse([{"id": WORKSPACE_A, "lab_count": 2, "disabled_apps": []}]))
    fake.route("POST", "/rest/v1/lab_reservation_requests",
               FakeResponse([{"id": "request-authenticated"}], status_code=201))

    payload = _valid_payload()
    payload["requester_user_id"] = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
    response = client.post("/api/public/reservalab/requests", json=payload)

    assert response.status_code == 201
    insert = next(call for call in fake.calls
                  if call["method"] == "POST"
                  and "lab_reservation_requests" in call["url"])
    assert insert["kwargs"]["json"]["requester_user_id"] == "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"


def test_public_status_uses_token_hash_and_never_accepts_unknown_token(public_client):
    client, fake, root_api = public_client
    assert client.get("/api/public/reservalab/requests/status").status_code == 404

    token = "T" * 40
    digest = hashlib.sha256(token.encode()).hexdigest()
    fake.route("GET", f"tracking_token_hash=eq.{digest}", FakeResponse([
        {"id": "request-1", "requester_name": "Pessoa", "status": "pendente"}
    ]))
    response = client.get(
        "/api/public/reservalab/requests/status",
        headers={"X-Reservation-Tracking-Token": token},
    )

    assert response.status_code == 200
    assert response.get_json()["request"]["id"] == "request-1"
    assert digest in fake.calls[-1]["url"]
    assert token not in fake.calls[-1]["url"]
