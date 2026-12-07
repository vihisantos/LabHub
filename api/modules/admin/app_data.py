"""Builders puros para respostas do fluxo administrativo de limpeza de dados."""


def build_app_data_purge_payload(app_id, data):
    """Monta a resposta de sucesso preservando o contrato legado da RPC."""
    result_kind = data.get('result')
    deleted = data.get('deleted') or {}
    total = int(data.get('totalDeleted') or 0)
    payload = {
        'ok': True,
        'appId': app_id,
        'backupId': data.get('backupId'),
        'backupExpiresAt': data.get('backupExpiresAt'),
        'deleted': deleted,
        'totalDeleted': total,
        'auditId': data.get('auditId'),
    }
    if result_kind == 'empty':
        payload['empty'] = True
    return payload
