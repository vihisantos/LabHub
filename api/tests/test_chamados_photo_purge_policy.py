"""Testes da política de retenção de fotos de Chamados."""

from datetime import datetime, timezone
from pathlib import Path
import sys

API_ROOT = Path(__file__).resolve().parents[1]
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))

from modules.chamados.photo_purge import photo_purge_eligible

CUTOFF = datetime(2026, 1, 1, tzinfo=timezone.utc)


def test_closed_ticket_uses_closed_at_for_retention():
    assert photo_purge_eligible({"status": "fechado", "closedAt": "2025-12-31T23:59:59Z"}, CUTOFF)
    assert not photo_purge_eligible({"status": "fechado", "closedAt": "2026-01-01T00:00:00Z"}, CUTOFF)
    assert not photo_purge_eligible({"status": "fechado", "closedAt": "2026-02-01T00:00:00Z"}, CUTOFF)


def test_rejected_ticket_uses_updated_at_as_conservative_bound():
    assert photo_purge_eligible({"status": "indeferido", "updatedAt": "2025-12-31T23:59:59+00:00"}, CUTOFF)
    assert not photo_purge_eligible({"status": "indeferido", "closedAt": "2020-01-01T00:00:00Z"}, CUTOFF)
    assert not photo_purge_eligible({"status": "indeferido", "updatedAt": "2026-01-01T00:00:00Z"}, CUTOFF)


def test_non_terminal_or_invalid_timestamp_is_never_eligible():
    for ticket in (
        {"status": "aberto", "closedAt": "2020-01-01T00:00:00Z"},
        {"status": "fechado", "closedAt": "invalid"},
        {"status": "fechado", "closedAt": None},
        {"status": "fechado", "closedAt": "2020-01-01T00:00:00"},
        {},
    ):
        assert not photo_purge_eligible(ticket, CUTOFF)
