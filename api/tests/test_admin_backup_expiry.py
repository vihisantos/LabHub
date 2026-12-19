from datetime import datetime, timezone
from pathlib import Path
import sys

API_DIR = Path(__file__).resolve().parents[1]
if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))

from modules.admin.backups import is_backup_expired


def test_empty_expiry_keeps_legacy_non_expired_behavior():
    now = datetime(2026, 12, 6, tzinfo=timezone.utc)
    assert is_backup_expired("", now) is False
    assert is_backup_expired(None, now) is False


def test_expiry_with_z_suffix_is_normalized_and_compared():
    now = datetime(2026, 12, 6, 12, tzinfo=timezone.utc)
    assert is_backup_expired("2026-12-06T11:59:59Z", now) is True
    assert is_backup_expired("2026-12-06T12:00:00Z", now) is False
    assert is_backup_expired("2026-12-06T12:00:01Z", now) is False


def test_invalid_expiry_propagates_value_error():
    import pytest
    with pytest.raises(ValueError):
        is_backup_expired("not-a-timestamp", datetime(2026, 12, 6, tzinfo=timezone.utc))
