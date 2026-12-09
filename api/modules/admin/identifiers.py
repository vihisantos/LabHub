"""Validação de identificadores UUID usados pelas rotas administrativas."""

import re

_ADMIN_UUID_RE = re.compile(
    r'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
)


def is_valid_admin_uuid(value):
    """Preserva o guard legado: valor truthy e correspondência UUID completa."""
    return bool(value and _ADMIN_UUID_RE.match(value))
