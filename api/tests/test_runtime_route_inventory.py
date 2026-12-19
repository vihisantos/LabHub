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


def test_membership_routes_preserve_distinct_http_methods():
    routes = build_runtime_route_inventory()
    membership_routes = {
        route["endpoint"]: set(route["methods"])
        for route in routes
        if route["rule"] == "/api/admin/users/<user_id>/membership"
    }

    assert membership_routes["admin_upsert_membership"] == {"POST", "OPTIONS"}
    assert membership_routes["admin_remove_membership"] == {"DELETE", "OPTIONS"}


def test_runtime_inventory_has_no_overlapping_methods_for_distinct_endpoints():
    routes = build_runtime_route_inventory()
    by_rule = {}
    for route in routes:
        methods = set(route["methods"]) - {"HEAD", "OPTIONS"}
        by_rule.setdefault(route["rule"], []).append((route["endpoint"], methods))

    collisions = []
    for rule, entries in by_rule.items():
        for index, (endpoint, methods) in enumerate(entries):
            for other_endpoint, other_methods in entries[index + 1:]:
                overlap = methods & other_methods
                if endpoint != other_endpoint and overlap:
                    collisions.append((rule, endpoint, other_endpoint, sorted(overlap)))

    assert collisions == []


def test_versioned_inventory_matches_current_runtime_inventory():
    import json

    repository_root = Path(__file__).resolve().parents[2]
    inventory_path = (
        repository_root
        / "docs"
        / "audits"
        / "architecture"
        / "runtime-route-inventory-2026-12-19.json"
    )
    versioned_inventory = json.loads(inventory_path.read_text(encoding="utf-8"))

    runtime_routes = build_runtime_route_inventory()
    assert versioned_inventory == {
        "route_count": len(runtime_routes),
        "routes": runtime_routes,
    }
