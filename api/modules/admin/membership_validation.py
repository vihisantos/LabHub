"""Validações de entrada compartilhadas pelos endpoints de membership."""

import re

_UUID_RE = re.compile(
    r'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
)


def validate_membership_workspace_id(value):
    """Preserva a validação legada de workspace_id dos endpoints de membership."""
    return isinstance(value, str) and bool(_UUID_RE.match(value))
