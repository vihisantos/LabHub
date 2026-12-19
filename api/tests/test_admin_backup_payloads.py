import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from modules.admin.backup_payloads import (
    build_workspace_audit_payload,
    build_workspace_backup_payload,
)


def test_workspace_backup_payload_preserves_all_legacy_fields():
    workspace_data = {'id': 'ws-1', 'name': 'Piracicaba', 'settings': {'enabled': True}}
    payload = build_workspace_backup_payload(
        workspace_id='ws-1',
        workspace_name='Piracicaba',
        workspace_data=workspace_data,
        deleted_by='user-1',
        deleted_by_name='Admin',
        expires_at='2026-12-08T12:00:00+00:00',
    )

    assert payload == {
        'workspace_id': 'ws-1',
        'workspace_name': 'Piracicaba',
        'workspace_data': workspace_data,
        'deleted_by': 'user-1',
        'deleted_by_name': 'Admin',
        'expires_at': '2026-12-08T12:00:00+00:00',
    }
    assert payload['workspace_data'] is workspace_data


def test_workspace_audit_payload_preserves_delete_action():
    assert build_workspace_audit_payload(
        action='delete',
        workspace_id='ws-1',
        workspace_name='Piracicaba',
        actor_id='user-1',
        actor_name='Admin',
    ) == {
        'action': 'delete',
        'workspace_id': 'ws-1',
        'workspace_name': 'Piracicaba',
        'actor_id': 'user-1',
        'actor_name': 'Admin',
    }


def test_workspace_audit_payload_preserves_restore_action():
    assert build_workspace_audit_payload(
        action='restore',
        workspace_id='ws-1',
        workspace_name='Piracicaba',
        actor_id='user-1',
        actor_name='Admin',
    )['action'] == 'restore'
