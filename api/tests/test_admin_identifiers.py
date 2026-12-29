import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from modules.admin.identifiers import is_valid_admin_uuid


def test_admin_uuid_accepts_legacy_uuid_groups():
    assert is_valid_admin_uuid('123e4567-e89b-42d3-a456-426614174000')
    assert is_valid_admin_uuid('123E4567-E89B-42D3-A456-426614174000')
    assert is_valid_admin_uuid('123e4567-e89b-02d3-7456-426614174000')


def test_admin_uuid_rejects_empty_and_malformed_values():
    for value in ('', None, 'not-a-uuid', '123e4567-e89b-42d3-a456', '123e4567e89b42d3a456426614174000'):
        assert not is_valid_admin_uuid(value)


def test_admin_uuid_preserves_legacy_type_error_for_truthy_non_strings():
    for value in (123, {1: 2}, [1], True):
        try:
            is_valid_admin_uuid(value)
        except TypeError:
            pass
        else:
            raise AssertionError('truthy non-string values must retain the legacy regex TypeError')


def test_admin_uuid_rejects_falsy_non_string_values_without_type_error():
    for value in (0, {}, [], False):
        assert not is_valid_admin_uuid(value)
