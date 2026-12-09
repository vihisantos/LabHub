"""Pure payload builders for workspace backup and audit operations."""


def build_workspace_backup_payload(
    *, workspace_id, workspace_name, workspace_data, deleted_by, deleted_by_name, expires_at
):
    """Build the persisted backup record without changing its legacy fields."""
    return {
        'workspace_id': workspace_id,
        'workspace_name': workspace_name,
        'workspace_data': workspace_data,
        'deleted_by': deleted_by,
        'deleted_by_name': deleted_by_name,
        'expires_at': expires_at,
    }


def build_workspace_audit_payload(*, action, workspace_id, workspace_name, actor_id, actor_name):
    """Build the workspace audit record used by delete and restore operations."""
    return {
        'action': action,
        'workspace_id': workspace_id,
        'workspace_name': workspace_name,
        'actor_id': actor_id,
        'actor_name': actor_name,
    }
