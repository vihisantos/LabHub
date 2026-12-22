"""Executable runtime inventory for the composed Flask API.

Run from the repository root:
    python api/tools/audit_runtime_routes.py

This deliberately loads the same singleton used by the API tests. It reports
Flask's actual url_map rather than estimating routes from decorators.
"""
from __future__ import annotations

import json
import sys
from contextlib import redirect_stdout
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TESTS_DIR = ROOT / "api" / "tests"
# Executar este arquivo diretamente coloca apenas api/tools em sys.path.
# O loader importa api.core.application via o módulo legado; portanto a raiz
# do repositório também precisa estar disponível.
for path in (ROOT, TESTS_DIR):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

from _api_loader import load_api  # noqa: E402


def build_runtime_route_inventory() -> list[dict[str, object]]:
    """Return a deterministic, serializable view of every registered route."""
    # Legacy module initialization may print configuration warnings. Keep
    # stdout machine-readable because CI redirects it directly to the JSON
    # artifact; preserve diagnostics in the job log on stderr.
    with redirect_stdout(sys.stderr):
        module = load_api()
    app = module.app
    inventory = []

    for rule in app.url_map.iter_rules():
        view = app.view_functions.get(rule.endpoint)
        inventory.append(
            {
                "rule": rule.rule,
                "methods": sorted(rule.methods or ()),
                "endpoint": rule.endpoint,
                "handler_module": getattr(view, "__module__", None),
                "handler_name": getattr(view, "__name__", None),
            }
        )

    return sorted(
        inventory,
        key=lambda item: (
            str(item["rule"]),
            str(item["endpoint"]),
            ",".join(item["methods"]),
        ),
    )


if __name__ == "__main__":
    routes = build_runtime_route_inventory()
    print(json.dumps({"route_count": len(routes), "routes": routes}, indent=2))
