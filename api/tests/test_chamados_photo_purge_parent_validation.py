from datetime import datetime, timezone

from pathlib import Path
import sys

API_DIR = Path(__file__).resolve().parents[1]
if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))

from modules.chamados.photo_purge_parent_validation import photo_purge_parents_unchanged


CUTOFF = datetime(2026, 1, 1, tzinfo=timezone.utc)


def eligible(row, cutoff):
    return row.get("eligible") is True and cutoff == CUTOFF


def test_all_parents_must_remain_eligible_and_identical():
    scanned = {
        "ticket-a": {"eligible": True, "workspace_id": "w1", "photos": "a"},
        "ticket-b": {"eligible": True, "workspace_id": "w1", "photos": "b"},
    }
    current = {key: dict(value) for key, value in scanned.items()}
    assert photo_purge_parents_unchanged(
        current, ["ticket-a", "ticket-b"], scanned, CUTOFF, eligible,
    )


def test_missing_parent_fails_closed():
    scanned = {"ticket-a": {"eligible": True}}
    assert not photo_purge_parents_unchanged(
        {}, ["ticket-a"], scanned, CUTOFF, eligible,
    )


def test_changed_parent_snapshot_blocks_deletion():
    scanned = {"ticket-a": {"eligible": True, "workspace_id": "w1", "photos": "old"}}
    current = {"ticket-a": {"eligible": True, "workspace_id": "w1", "photos": "new"}}
    assert not photo_purge_parents_unchanged(
        current, ["ticket-a"], scanned, CUTOFF, eligible,
    )


def test_ineligible_parent_blocks_deletion_even_if_snapshot_matches():
    snapshot = {"ticket-a": {"eligible": False, "workspace_id": "w1"}}
    assert not photo_purge_parents_unchanged(
        snapshot, ["ticket-a"], snapshot, CUTOFF, eligible,
    )


def test_empty_parent_list_is_valid():
    assert photo_purge_parents_unchanged({}, [], {}, CUTOFF, eligible)
