"""Regression checks for the runtime Flask route inventory."""
import io
import sys
from contextlib import redirect_stdout
from pathlib import Path

API_DIR = Path(__file__).resolve().parents[1]
TOOLS_DIR = API_DIR / "tools"
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

from audit_runtime_routes import build_runtime_route_inventory


def test_runtime_inventory_matches_composed_flask_url_map():
    routes = build_runtime_route_inventory()

    # The current composition has more than fifty API routes. Keep this as a
    # floor so intentional removals require an explicit audit update.
    api_routes = [route for route in routes if str(route["rule"]).startswith("/api/")]
    assert len(api_routes) >= 50

    # Every registered route must resolve to a real Flask view function.
    assert all(route["endpoint"] and route["handler_name"] for route in routes)

    # Flask's effective map must not contain duplicate rule/endpoint/method
    # combinations, even when modules are loaded through the legacy adapter.
    identities = [
        (route["rule"], route["endpoint"], tuple(route["methods"]))
        for route in routes
    ]
    assert len(identities) == len(set(identities))


def test_runtime_inventory_includes_reservalab_and_health_boundaries():
    routes = build_runtime_route_inventory()
    rules = {route["rule"] for route in routes}

    assert "/api/reservas" in rules
    assert "/api/health" in rules


def test_runtime_inventory_keeps_stdout_clean_for_json_artifact():
    output = io.StringIO()
    with redirect_stdout(output):
        build_runtime_route_inventory()

    assert output.getvalue() == ""
