from pathlib import Path
import sys

API_DIR = Path(__file__).resolve().parents[1]
if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))

from modules.chamados.photo_purge_candidates import eligible_photo_purge_candidates


def _ref(parent_id, workspace_id):
    row = {"workspace_id": workspace_id}
    return ("https://res.cloudinary.com/example/image/upload/chamados/photo", parent_id,
            "chamados_tickets", row, row.get("photos"))


def test_keeps_asset_when_all_references_are_eligible_and_workspace_matches():
    refs = [_ref("ticket-a", "workspace-a"), _ref("ticket-b", "workspace-b")]
    references = {"chamados/shared": refs}
    tickets = {
        "ticket-a": {"workspace_id": "workspace-a"},
        "ticket-b": {"workspace_id": "workspace-b"},
    }

    result = eligible_photo_purge_candidates(references, {"ticket-a", "ticket-b"}, tickets)

    assert result == references
    assert result["chamados/shared"] is refs


def test_rejects_shared_asset_when_any_reference_is_not_eligible():
    references = {"chamados/shared": [_ref("ticket-a", "workspace-a"),
                                      _ref("ticket-b", "workspace-b")]}
    tickets = {
        "ticket-a": {"workspace_id": "workspace-a"},
        "ticket-b": {"workspace_id": "workspace-b"},
    }

    assert eligible_photo_purge_candidates(references, {"ticket-a"}, tickets) == {}


def test_rejects_reference_when_workspace_does_not_match_ticket_snapshot():
    references = {"chamados/photo": [_ref("ticket-a", "workspace-other")]}
    tickets = {"ticket-a": {"workspace_id": "workspace-a"}}

    assert eligible_photo_purge_candidates(references, {"ticket-a"}, tickets) == {}


def test_rejects_missing_or_empty_workspace():
    references = {
        "chamados/missing": [_ref("ticket-a", None)],
        "chamados/empty": [_ref("ticket-b", "")],
    }
    tickets = {
        "ticket-a": {"workspace_id": None},
        "ticket-b": {"workspace_id": ""},
    }

    assert eligible_photo_purge_candidates(references, {"ticket-a", "ticket-b"}, tickets) == {}


def test_empty_reference_set_returns_no_candidates():
    assert eligible_photo_purge_candidates({}, set(), {}) == {}
