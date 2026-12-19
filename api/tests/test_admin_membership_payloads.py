import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from modules.admin.membership_payloads import build_membership_rpc_payload


def test_build_upsert_membership_rpc_payload():
    assert build_membership_rpc_payload(
        'upsert', 'user-id', 'workspace-id', role_slug='tec'
    ) == {
        'p_user_id': 'user-id',
        'p_workspace_id': 'workspace-id',
        'p_role_slug': 'tec',
    }


def test_build_remove_membership_rpc_payload():
    assert build_membership_rpc_payload('remove', 'user-id', 'workspace-id') == {
        'p_user_id': 'user-id',
        'p_workspace_id': 'workspace-id',
    }


def test_build_set_manager_membership_rpc_payload():
    assert build_membership_rpc_payload(
        'set_manager', 'user-id', 'workspace-id', manager_id='manager-id'
    ) == {
        'p_user_id': 'user-id',
        'p_workspace_id': 'workspace-id',
        'p_manager_membership_id': 'manager-id',
    }


def test_build_set_manager_membership_rpc_payload_clears_manager():
    assert build_membership_rpc_payload(
        'set_manager', 'user-id', 'workspace-id', manager_id=None
    ) == {
        'p_user_id': 'user-id',
        'p_workspace_id': 'workspace-id',
        'p_manager_membership_id': None,
    }


def test_unknown_membership_rpc_operation_fails_explicitly():
    try:
        build_membership_rpc_payload('unknown', 'user-id', 'workspace-id')
    except ValueError as exc:
        assert str(exc) == 'unknown membership RPC operation'
    else:
        raise AssertionError('unknown operation must fail')
