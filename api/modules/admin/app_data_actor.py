"""Identidade do ator usada no fluxo de limpeza administrativa de dados."""


def app_data_actor_name(actor):
    """Preserva a identificação legada por nome, e-mail ou string vazia."""
    actor = actor or {}
    return actor.get('name') or actor.get('email') or ''
