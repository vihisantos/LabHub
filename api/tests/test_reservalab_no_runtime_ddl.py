"""Regressão: ReservaLab não depende mais da planilha nem de lab_count dinâmico."""

from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
RESERVALAB_API = ROOT / "src" / "apps" / "reservalab" / "api" / "app.py"


def test_reservalab_runtime_has_no_spreadsheet_or_lab_count_helpers():
    source = RESERVALAB_API.read_text(encoding="utf-8")
    forbidden = (
        "ARQUIVO_URL",
        "_resolve_spreadsheet_url",
        "_get_workspace_lab_count",
        "_ensure_workspaces_lab_count",
        "openpyxl",
        "sharepoint",
    )
    for legacy_symbol in forbidden:
        assert legacy_symbol.lower() not in source.lower(), legacy_symbol
