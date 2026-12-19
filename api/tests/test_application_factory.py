"""Tests for the central Flask application factory."""
from pathlib import Path
import sys

from flask import Flask

API_DIR = Path(__file__).resolve().parents[1]
if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))

from api.core.application import create_app


def test_factory_creates_configurable_flask_application():
    app = create_app("labhub-test", {"TESTING": True, "APP_MARKER": "central"})

    assert isinstance(app, Flask)
    assert app.name == "labhub-test"
    assert app.config["TESTING"] is True
    assert app.config["APP_MARKER"] == "central"


def test_factory_preserves_api_wide_cors_behavior():
    app = create_app("labhub-cors-test", {"TESTING": True})

    @app.get("/_factory/ping")
    def ping():
        return {"ok": True}

    response = app.test_client().get(
        "/_factory/ping",
        headers={"Origin": "https://labhub.example"},
    )

    assert response.status_code == 200
    assert response.headers["Access-Control-Allow-Origin"] == "https://labhub.example"


def test_reservalab_consumes_factory_instead_of_constructing_flask():
    legacy_app = API_DIR.parent / "src" / "apps" / "reservalab" / "api" / "app.py"
    source = legacy_app.read_text(encoding="utf-8")

    assert "from api.core.application import create_app" in source
    assert "app = create_app(__name__)" in source
    assert "Flask(__name__)" not in source
    assert "CORS(app)" not in source
