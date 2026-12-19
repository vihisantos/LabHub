import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from modules.admin.backup_ids import is_valid_backup_id


def test_backup_id_accepts_legacy_uuid_format():
    assert is_valid_backup_id('123e4567-e89b-42d3-a456-426614174000')
    assert is_valid_backup_id('123E4567-E89B-42D3-A456-426614174000')
    assert is_valid_backup_id('123e4567-e89b-02d3-7456-426614174000')


def test_backup_id_rejects_empty_and_non_string_values():
    for value in (None, '', 123, {}, [], True):
        assert not is_valid_backup_id(value)


def test_backup_id_rejects_malformed_values():
    for value in ('not-a-uuid', '123e4567-e89b-42d3-a456', '123e4567e89b42d3a456426614174000'):
        assert not is_valid_backup_id(value)
