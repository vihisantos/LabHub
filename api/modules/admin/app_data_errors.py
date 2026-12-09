"""Mapeamento de erros da RPC de limpeza de dados administrativos."""


def app_data_purge_error_response(text):
    """Retorna payload e status legados para erros da RPC de purge."""
    if 'APP_DATA_BACKUP_TOO_LARGE' in text:
        return ({
            'error': (
                'O volume de dados excede o limite seguro de backup. '
                'Nada foi removido. Solicite limpeza administrativa específica.'
            ),
            'code': 'backup_too_large',
        }, 413)
    if 'WORKSPACE_NOT_FOUND' in text:
        return ({'error': 'Workspace não encontrado'}, 404)
    # Qualquer outro erro mantém rollback total e mensagem pública segura.
    return ({
        'error': 'Não foi possível concluir a limpeza. Nenhum dado foi removido.'
    }, 500)
