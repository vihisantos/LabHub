"""Testes puros da validação de estado dos lembretes de Chamados."""

from pathlib import Path
import sys

API_ROOT = Path(__file__).resolve().parents[1]
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))

import pytest

from modules.chamados.reminder_state import (
    reminder_transition_generation,
    valid_reminder_count,
    valid_reminder_generation,
    valid_reminder_state_shape,
)

MAX_COUNT = 10
MAX_GENERATION = 1_000_000_000


def test_reminder_count_accepts_only_bounded_non_boolean_integers():
    assert valid_reminder_count(0, MAX_COUNT)
    assert valid_reminder_count(MAX_COUNT, MAX_COUNT)
    for value in (True, False, -1, MAX_COUNT + 1, 1.0, "1", None):
        assert not valid_reminder_count(value, MAX_COUNT)


def test_reminder_generation_accepts_bounded_integer_or_integral_float():
    for value in (0, 1, 1.0, MAX_GENERATION):
        assert valid_reminder_generation(value, MAX_GENERATION)
    for value in (True, "1", -1, 1.5, float("nan"), MAX_GENERATION + 1, None):
        assert not valid_reminder_generation(value, MAX_GENERATION)


def test_reminder_state_shape_requires_known_typed_field_and_valid_generation():
    valid = dict(max_count=MAX_COUNT, max_generation=MAX_GENERATION)
    assert valid_reminder_state_shape({"reminder_count": 0}, **valid)
    assert valid_reminder_state_shape({"cycle_id": "cycle-1"}, **valid)
    assert not valid_reminder_state_shape({}, **valid)
    assert not valid_reminder_state_shape({"unknown": "value"}, **valid)
    assert not valid_reminder_state_shape({"reminder_count": True}, **valid)
    assert not valid_reminder_state_shape(
        {"reminder_count": 0, "transition_generation": None}, **valid
    )
    assert not valid_reminder_state_shape(
        {"reminder_count": 0, "legacy_generation_migrated": True}, **valid
    )
    assert valid_reminder_state_shape(
        {"reminder_count": 0, "transition_generation": 2}, **valid
    )


def test_transition_generation_preserves_legacy_and_fail_closed_rules():
    assert reminder_transition_generation({}, max_generation=MAX_GENERATION) == 0
    assert reminder_transition_generation(
        {"transition_generation": 3.0}, max_generation=MAX_GENERATION
    ) == 3
    with pytest.raises(ValueError):
        reminder_transition_generation(None, max_generation=MAX_GENERATION)
    with pytest.raises(ValueError):
        reminder_transition_generation(
            {"legacy_generation_migrated": True}, max_generation=MAX_GENERATION
        )
    with pytest.raises(ValueError):
        reminder_transition_generation(
            {"transition_generation": None}, max_generation=MAX_GENERATION
        )
