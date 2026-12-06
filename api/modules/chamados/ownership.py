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
