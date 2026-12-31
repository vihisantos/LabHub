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

    rules = [rule for rule in app.url_map.iter_rules() if rule.rule == "/_registry/once"]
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

    assert not any(rule.rule == "/_registry/second" for rule in app.url_map.iter_rules())


def test_explicit_endpoint_and_route_options_are_preserved():
    app = Flask("route-registry-options")

    @register_route_once(app, "/_registry/custom", methods=["POST"], endpoint="custom")
    def endpoint():
        return "ok"

    rule = next(rule for rule in app.url_map.iter_rules() if rule.rule == "/_registry/custom")
    assert rule.endpoint == "custom"
    assert rule.methods == {"POST", "OPTIONS"}


def test_same_endpoint_and_rule_with_different_methods_fails_loudly():
    app = Flask("route-registry-method-collision")

    @register_route_once(app, "/_registry/method", methods=["POST"])
    def endpoint():
        return "post"

    try:
        @register_route_once(app, "/_registry/method", methods=["DELETE"])
        def endpoint():
            return "delete"
    except AssertionError as exc:
        assert "colisão de métodos" in str(exc)
    else:
        raise AssertionError("expected a method mismatch to fail")

    rule = next(rule for rule in app.url_map.iter_rules() if rule.rule == "/_registry/method")
    assert rule.methods == {"POST", "OPTIONS"}


def test_distinct_endpoints_cannot_claim_same_rule_and_method():
    app = Flask("route-registry-shadowed-route")

    @register_route_once(app, "/_registry/shared", methods=["POST"])
    def first():
        return "first"

    try:
        @register_route_once(app, "/_registry/shared", methods=["POST"])
        def second():
            return "second"
    except AssertionError as exc:
        assert "colisão de rota" in str(exc)
    else:
        raise AssertionError("expected an overlapping route to fail")


def test_same_rule_can_be_registered_by_distinct_endpoints_for_disjoint_methods():
    app = Flask("route-registry-disjoint-methods")

    @register_route_once(app, "/_registry/shared-methods", methods=["POST"])
    def create():
        return "created"

    @register_route_once(app, "/_registry/shared-methods", methods=["DELETE"])
    def remove():
        return "removed"

    rules = [rule for rule in app.url_map.iter_rules() if rule.rule == "/_registry/shared-methods"]
    assert len(rules) == 2


def test_automatic_options_respects_flask_app_configuration():
    app = Flask("route-registry-no-automatic-options")
    app.config["PROVIDE_AUTOMATIC_OPTIONS"] = False

    @register_route_once(app, "/_registry/no-options", methods=["GET"])
    def endpoint():
        return "ok"

    rule = next(rule for rule in app.url_map.iter_rules() if rule.rule == "/_registry/no-options")
    assert rule.methods == {"GET", "HEAD"}


def test_view_can_disable_automatic_options():
    app = Flask("route-registry-view-options")

    def endpoint():
        return "ok"

    endpoint.provide_automatic_options = False
    register_route_once(app, "/_registry/view-options", methods=["GET"])(endpoint)

    rule = next(rule for rule in app.url_map.iter_rules() if rule.rule == "/_registry/view-options")
    assert rule.methods == {"GET", "HEAD"}


def test_head_method_collisions_are_not_ignored():
    app = Flask("route-registry-head-collision")

    @register_route_once(app, "/_registry/head", methods=["HEAD"])
    def head_only():
        return "head"

    try:
        @register_route_once(app, "/_registry/head", methods=["GET"])
        def get_route():
            return "get"
    except AssertionError as exc:
        assert "colisão de rota" in str(exc)
    else:
        raise AssertionError("expected GET/HEAD overlap to fail")



def test_explicit_options_method_collides_with_another_endpoint():
    app = Flask("route-registry-explicit-options-collision")

    @register_route_once(app, "/_registry/explicit-options", methods=["OPTIONS"])
    def explicit_options():
        return "options"

    try:
        @register_route_once(app, "/_registry/explicit-options", methods=["POST"])
        def post_route():
            return "post"
    except AssertionError as exc:
        assert "colisão de rota" in str(exc)
        assert "OPTIONS" in str(exc)
    else:
        raise AssertionError("expected an explicit OPTIONS collision to fail")



def test_required_options_method_disables_automatic_options():
    app = Flask("route-registry-required-options")

    def endpoint():
        return "ok"

    endpoint.required_methods = {"OPTIONS"}
    register_route_once(app, "/_registry/required-options", methods=["POST"])(endpoint)

    rule = next(rule for rule in app.url_map.iter_rules() if rule.rule == "/_registry/required-options")
    assert rule.methods == {"POST", "OPTIONS"}
