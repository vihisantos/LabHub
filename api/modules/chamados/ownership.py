"""Políticas puras de ownership dos chamados."""


def ticket_owner(ticket):
    """Id do usuário que detém o atendimento (string vazia ⇒ sem responsável)."""
    return str(ticket.get('assignedToUserId') or '').strip()


def can_operate_ticket(actor, ticket, workspace_id, is_assigner):
    """Verifica se o ator pode operar um chamado considerando seu responsável.

    O callback de assigner mantém a resolução RBAC no limite da aplicação e só
    é consultado quando o chamado pertence a outra pessoa.
    """
    if not actor:
        return False
    if actor.get('is_super_admin'):
        return True
    owner = ticket_owner(ticket)
    if not owner:
        return True
    if str(actor.get('id') or '') == owner:
        return True
    return bool(is_assigner(actor, workspace_id))


def eligible_to_attend(profile_id, workspace_id, is_super_admin, can_claim):
    """Verifica a elegibilidade para atender usando o resolver RBAC injetado.

    A política permanece fail-closed quando falta identidade ou workspace.
    O callback mantém a avaliação RBAC no limite da aplicação.
    """
    if not profile_id or not workspace_id:
        return False
    return bool(can_claim(
        {'id': profile_id, 'is_super_admin': bool(is_super_admin)},
        workspace_id,
        'ticket.claim',
        'workspace',
    ))
