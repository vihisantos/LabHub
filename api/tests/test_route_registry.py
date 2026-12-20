"""Contract tests for the shared Flask route registry."""
from pathlib import Path
import sys

from flask import Flask

API_DIR = Path(__file__).resolve().parents[1]
if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))

from modules.core.route_registry import register_route_once


def test_same_endpoint_and_rule_is_registered_only_once():
    app = Flask("route-registry-idempotent")

    @register_route_once(app, "/_registry/once", methods=["GET"])
    def endpoint():
        return "ok"

    @register_route_once(app, "/_registry/once", methods=["GET"])
    def endpoint():
        return "ok-again"

    rules = [
        rule for rule in app.url_map.iter_rules()
        if rule.rule == "/_registry/once"
    ]
    assert len(rules) == 1
    assert app.view_functions["endpoint"]() == "ok"


def test_same_endpoint_on_different_rule_fails_loudly():
    app = Flask("route-registry-collision")

    @register_route_once(app, "/_registry/first", methods=["GET"])
    def endpoint():
        return "first"

    try:
        @register_route_once(app, "/_registry/second", methods=["GET"])
        def endpoint():
            return "second"
    except AssertionError as exc:
        assert "colisão de endpoint" in str(exc)
    else:
        raise AssertionError("expected a route collision to fail")

    assert not any(
        rule.rule == "/_registry/second"
        for rule in app.url_map.iter_rules()
    )


def test_explicit_endpoint_and_route_options_are_preserved():
    app = Flask("route-registry-options")

    @register_route_once(app, "/_registry/custom", methods=["POST"], endpoint="custom")
    def endpoint():
        return "ok"

    rule = next(rule for rule in app.url_map.iter_rules() if rule.rule == "/_registry/custom")
    assert rule.endpoint == "custom"
    assert rule.methods == {"POST", "OPTIONS"}
