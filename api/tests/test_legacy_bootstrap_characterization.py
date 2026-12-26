"""Executable characterization of the current root/ReservaLab Flask bootstrap.

These tests intentionally document the existing coupling for Issue #413. They
are not the desired architecture and must be revised when an independently
composed root application is introduced.
"""
import importlib
import sys
from pathlib import Path

API_DIR = Path(__file__).resolve().parents[1]
TOOLS_DIR = API_DIR / "tools"
TESTS_DIR = API_DIR / "tests"
for path in (API_DIR, TOOLS_DIR, TESTS_DIR):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

from _api_loader import load_api


def test_core_runtime_owns_the_singleton_consumed_by_both_entrypoints():
    root_api = load_api()
    legacy = importlib.import_module("app")
    from api.core.runtime import app as core_app

    assert core_app is root_api.app
    assert core_app is legacy.app


def test_root_api_and_reservalab_share_the_exact_flask_singleton():
    root_api = load_api()
    legacy = importlib.import_module("app")

    assert root_api.app is legacy.app


def test_composed_singleton_contains_handlers_owned_by_both_entrypoints():
    root_api = load_api()
    legacy = importlib.import_module("app")

    owners = {
        getattr(view, "__module__", None)
        for view in root_api.app.view_functions.values()
    }

    assert legacy.__name__ in owners
    assert root_api.__name__ in owners


def test_core_factory_can_create_a_distinct_app_without_mutating_legacy_routes():
    root_api = load_api()
    legacy = importlib.import_module("app")

    from api.core.application import create_app

    legacy_rules_before = {
        (rule.rule, rule.endpoint, tuple(sorted(rule.methods or ())))
        for rule in legacy.app.url_map.iter_rules()
    }
    independent = create_app("labhub-independent-bootstrap-test", {"TESTING": True})

    assert independent is not root_api.app
    assert independent is not legacy.app
    assert set(independent.view_functions) == {"static"}
    assert {
        (rule.rule, rule.endpoint, tuple(sorted(rule.methods or ())))
        for rule in legacy.app.url_map.iter_rules()
    } == legacy_rules_before
