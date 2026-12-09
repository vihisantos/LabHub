from pathlib import Path
import sys

API_DIR = Path(__file__).resolve().parents[1]
if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))

from modules.chamados.photo_purge_update import build_photo_purge_update


def test_ticket_update_keeps_status_workspace_and_retention_timestamp_guards():
    row = {
        "workspace_id": "workspace-1",
        "status": "fechado",
        "closedAt": "2026-01-01T00:00:00+00:00",
        "photos": "https://res.cloudinary.com/demo/image/upload/chamados/a",
    }
    field, params, value = build_photo_purge_update(
        "chamados_tickets", "ticket-1", "ticket-1", row,
        row["photos"], set(),
    )
    assert field == "photos"
    assert params == {
        "id": "eq.ticket-1",
        "workspace_id": "eq.workspace-1",
        "photos": "eq." + row["photos"],
        "status": "eq.fechado",
        "closedAt": "eq.2026-01-01T00:00:00+00:00",
    }
    assert value == ""


def test_event_update_keeps_ticket_and_original_payload_guards():
    original = '["one", "two", "three"]'
    row = {"workspace_id": "workspace-2"}
    field, params, value = build_photo_purge_update(
        "ticket_events", "event-1", "ticket-9", row, original, {"two"},
    )
    assert field == "photo_urls"
    assert params == {
        "id": "eq.event-1",
        "workspace_id": "eq.workspace-2",
        "photo_urls": "eq." + original,
        "ticket_id": "eq.ticket-9",
    }
    assert value == '["one", "three"]'


def test_ticket_indeferido_uses_updated_at_guard():
    row = {
        "workspace_id": "workspace-1",
        "status": "indeferido",
        "updatedAt": "2026-01-02T00:00:00+00:00",
        "photos": "photo-url",
    }
    field, params, value = build_photo_purge_update(
        "chamados_tickets", "ticket-2", "ticket-2", row, "photo-url", set(),
    )
    assert field == "photos"
    assert params["updatedAt"] == "eq.2026-01-02T00:00:00+00:00"
    assert "closedAt" not in params
    assert value == ""
