"""Validação do identificador de backups administrativos."""

import re

_BACKUP_ID_RE = re.compile(
    r'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
)


def is_valid_backup_id(value):
    """Preserva o formato UUID legado aceito pelas rotas de backup."""
    return bool(value and isinstance(value, str) and _BACKUP_ID_RE.match(value))
