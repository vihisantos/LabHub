import sys
from pathlib import Path

API_ROOT = Path(__file__).resolve().parents[1]
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))

from modules.admin.rejection import classify_rejection_status


def test_rejected_status_is_idempotent():
    assert classify_rejection_status('rejected', 'rejected', 'pending') == 'idempotent'


def test_pending_status_can_be_rejected():
    assert classify_rejection_status('pending', 'rejected', 'pending') == 'reject'


def test_other_and_missing_statuses_are_conflicts():
    assert classify_rejection_status('active', 'rejected', 'pending') == 'conflict'
    assert classify_rejection_status('blocked', 'rejected', 'pending') == 'conflict'
    assert classify_rejection_status(None, 'rejected', 'pending') == 'conflict'
