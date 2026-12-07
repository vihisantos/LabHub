"""Builders puros dos payloads de consulta de dados administrativos."""


def build_app_data_describe_payload(app_id, workspace_id, data):
    """Monta a resposta da descrição sem alterar os dados retornados pela RPC."""
    tables = data.get('tables') or {}
    return {
        'ok': True,
        'appId': app_id,
        'workspaceId': workspace_id,
        'tables': tables,
        'total': data.get('total', 0),
    }
