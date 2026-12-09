"""Limites e validação de campos textuais do domínio Chamados."""

MAX_FIELD_LENGTHS = {
    'workspace_id': 50,
    'roomName': 100,
    'reportedBy': 100,
    'reportedByEmail': 150,
    'problemCategory': 100,
    'problemArea': 20,
    'problemDescription': 2000,
    'assignedTo': 100,
    'assignedToUserId': 50,
    'statusNote': 1000,
    'author': 100,
    'content': 2000,
}


def validate_field_length(key: str, value: str) -> str | None:
    """Valida o comprimento de um campo. Retorna mensagem de erro ou None."""
    max_len = MAX_FIELD_LENGTHS.get(key)
    if max_len and len(value) > max_len:
        return f'Campo {key} muito longo (máximo {max_len} caracteres)'
    return None
