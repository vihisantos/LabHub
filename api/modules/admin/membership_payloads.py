"""Builders dos payloads das RPCs de membership do Admin."""

def build_membership_rpc_payload(operation, user_id, workspace_id, role_slug=None,
                                 manager_id=None):
    """Monta os parâmetros legados de cada RPC de membership."""
    payload = {
        'p_user_id': user_id,
        'p_workspace_id': str(workspace_id),
    }

    if operation == 'upsert':
        payload['p_role_slug'] = role_slug
        return payload
    if operation == 'remove':
        return payload
    if operation == 'set_manager':
        payload['p_manager_membership_id'] = str(manager_id) if manager_id else None
        return payload

    raise ValueError('unknown membership RPC operation')
