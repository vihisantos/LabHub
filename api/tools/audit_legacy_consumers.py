"""Static consumer scan for symbols imported from the legacy ReservaLab app.

Run from the repository root:
    python api/tools/audit_legacy_consumers.py

This is a discovery aid, not proof of runtime reachability: results are textual
references and must be reviewed alongside imports, tests, schedules and callers.
"""
from __future__ import annotations

import ast
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ROOT_API = ROOT / "api" / "app.py"
EXCLUDED_PARTS = {
    ".git", ".venv", "venv", "node_modules", "__pycache__", ".pytest_cache",
}


def legacy_imports() -> list[str]:
    tree = ast.parse(ROOT_API.read_text(encoding="utf-8"), filename=str(ROOT_API))
    names: list[str] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.module == "app":
            names.extend(alias.asname or alias.name for alias in node.names)
    return sorted(set(names))


def python_sources() -> list[Path]:
    return sorted(
        path for path in ROOT.rglob("*.py")
        if not any(part in EXCLUDED_PARTS for part in path.parts)
    )


def scan_consumers() -> dict[str, list[str]]:
    symbols = legacy_imports()
    sources = python_sources()
    results: dict[str, list[str]] = {symbol: [] for symbol in symbols}

    for path in sources:
        if path.resolve() == ROOT_API.resolve():
            continue
        try:
            source = path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        relative = path.relative_to(ROOT).as_posix()
        for symbol in symbols:
            if re.search(rf"\\b{re.escape(symbol)}\\b", source):
                results[symbol].append(relative)

    return results


if __name__ == "__main__":
    consumers = scan_consumers()
    print(json.dumps({
        "source": "api/app.py: from app import (...)",
        "method": "textual Python identifier search; review results manually",
        "symbols": [
            {"symbol": symbol, "consumer_files": files, "consumer_count": len(files)}
            for symbol, files in consumers.items()
        ],
    }, indent=2))
