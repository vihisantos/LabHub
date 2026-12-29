"""Testes da política de tamanho dos campos de Chamados."""

from pathlib import Path
import sys

API_ROOT = Path(__file__).resolve().parents[1]
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))

from modules.chamados.validation import (
    MAX_FIELD_LENGTHS,
    validate_field_length,
)


def test_all_known_fields_accept_their_exact_limit():
    for key, limit in MAX_FIELD_LENGTHS.items():
        assert validate_field_length(key, "x" * limit) is None


def test_all_known_fields_reject_values_over_their_limit():
    for key, limit in MAX_FIELD_LENGTHS.items():
        assert validate_field_length(key, "x" * (limit + 1)) == (
            f"Campo {key} muito longo (máximo {limit} caracteres)"
        )


def test_unknown_field_keeps_legacy_unrestricted_behavior():
    assert validate_field_length("unknown_field", "x" * 10000) is None
