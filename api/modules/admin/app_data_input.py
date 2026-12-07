"""Validação pura da entrada do fluxo de limpeza de dados administrativos."""


def validate_app_data_purge_input(body, workspace_id, supported_apps):
    """Retorna (app_id, error_kind, message), preservando a precedência legada."""
    body = body or {}
    app_id = str(body.get('appId') or body.get('app_id') or '').strip()
    if not app_id:
        return None, 'required', 'appId é obrigatório'
    if app_id not in supported_apps:
        return None, 'unsupported', f'App "{app_id}" não suporta limpeza de dados'
    if body.get('workspaceId') and str(body['workspaceId']) != str(workspace_id):
        return None, 'workspace', 'Access denied to this workspace'
    return app_id, None, None
