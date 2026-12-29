import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from modules.admin.membership_validation import validate_membership_workspace_id


def test_membership_workspace_id_accepts_valid_uuid():
    assert validate_membership_workspace_id('123e4567-e89b-42d3-a456-426614174000')
    assert validate_membership_workspace_id('123E4567-E89B-42D3-A456-426614174000')


def test_membership_workspace_id_rejects_non_strings():
    for value in (None, 123, {}, [], True):
        assert not validate_membership_workspace_id(value)


def test_membership_workspace_id_rejects_malformed_uuid():
    for value in ('', 'not-a-uuid', '123e4567-e89b-42d3-a456', '123e4567e89b42d3a456426614174000'):
        assert not validate_membership_workspace_id(value)


def test_membership_workspace_id_preserves_legacy_permissive_uuid_groups():
    assert validate_membership_workspace_id('123e4567-e89b-02d3-a456-426614174000')
    assert validate_membership_workspace_id('123e4567-e89b-42d3-7456-426614174000')
