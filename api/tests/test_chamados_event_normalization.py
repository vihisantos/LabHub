from datetime import datetime, timezone
from unittest.mock import Mock

from modules.chamados.events import (
    interpret_event_status,
    normalize_event_row,
    parse_event_datetime,
    status_tie_is_ambiguous,
)


KNOWN = frozenset({"aberto", "a_caminho", "em_atendimento", "em_espera", "resolvido", "fechado", "indeferido"})
LEGACY = {"Aguardando técnico": "aberto", "Chamado resolvido": "resolvido"}


def test_parse_event_datetime_requires_timezone_and_normalizes_utc():
    parsed = parse_event_datetime("2026-12-06T12:00:00-03:00")
    assert parsed == datetime(2026, 12, 6, 15, 0, tzinfo=timezone.utc)
    assert parse_event_datetime("2026-12-06T12:00:00") is None
    assert parse_event_datetime("invalid") is None


def test_interpret_event_status_uses_allowlist_and_legacy_map():
    assert interpret_event_status({"newStatus": " RESOLVIDO "}, KNOWN, LEGACY) == "resolvido"
    assert interpret_event_status({"newStatus": "unknown"}, KNOWN, LEGACY) is None
    assert interpret_event_status({"content": "Aguardando técnico"}, KNOWN, LEGACY) == "aberto"
    assert interpret_event_status({"content": "texto arbitrário"}, KNOWN, LEGACY) is None


def test_normalize_event_row_preserves_conservative_validation():
    logger = Mock()
    row = normalize_event_row(
        {"id": "event-1", "createdAt": "2026-12-06T12:00:00Z", "newStatus": "aberto"},
        "ticket-1", known_statuses=KNOWN, legacy_status_by_content=LEGACY, logger=logger,
    )
    assert row == {
        "id": "event-1", "newStatus": "aberto",
        "createdAt": datetime(2026, 12, 6, 12, 0, tzinfo=timezone.utc),
    }
    assert normalize_event_row({}, "ticket-1", known_statuses=KNOWN,
                               legacy_status_by_content=LEGACY, logger=logger) is None
    assert normalize_event_row(
        {"id": "event-2", "createdAt": "2026-12-06T12:00:00Z", "newStatus": "unknown"},
        "ticket-1", known_statuses=KNOWN, legacy_status_by_content=LEGACY, logger=logger,
    ) is None
    logger.warning.assert_called_once()


def test_status_tie_is_ambiguous_until_a_later_terminal_event():
    at = datetime(2026, 12, 6, 12, 0, tzinfo=timezone.utc)
    rows = [
        {"newStatus": "resolvido", "createdAt": at},
        {"newStatus": "aberto", "createdAt": at},
    ]
    assert status_tie_is_ambiguous(rows) is True
    rows.append({"newStatus": "fechado", "createdAt": datetime(2026, 12, 6, 13, 0, tzinfo=timezone.utc)})
    assert status_tie_is_ambiguous(rows) is False
