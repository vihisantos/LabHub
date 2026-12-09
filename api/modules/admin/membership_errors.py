"""Mapeamento das falhas das RPCs de membership para respostas HTTP."""

def membership_rpc_failure(operation, message):
    """Retorna (mensagem pública, status HTTP) para falhas conhecidas de RPC."""
    message = message or ''

    if operation == 'upsert':
        if 'profile not found' in message:
            return 'Usuário não encontrado', 404
        if 'workspace not found' in message:
            return 'Unidade não encontrada', 404
        if 'not active' in message:
            return 'A conta precisa estar ativa para receber acesso', 403
        return 'Não foi possível gravar a membership', 502

    if operation == 'remove':
        if 'profile not found' in message:
            return 'Usuário não encontrado', 404
        return 'Não foi possível remover a membership', 502

    if operation == 'set_manager':
        if 'profile not found' in message or 'membership not found' in message:
            return 'Membership não encontrada', 404
        if 'not active' in message:
            return 'A conta precisa estar ativa para configurar responsável', 403
        if ('same workspace' in message or 'must be active' in message
                or 'cycle' in message or 'itself' in message):
            return 'Responsável inválido para esta unidade', 400
        return 'Não foi possível definir o responsável', 502

    raise ValueError('unknown membership RPC operation')
