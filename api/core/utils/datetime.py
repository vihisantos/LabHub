"""Utilitários compartilhados de data e hora para a API."""
from datetime import datetime


def parse_iso(value, label):
    """Converte uma data ISO 8601; retorna None para valores inválidos."""
    try:
        s = value.replace("Z", "+00:00") if isinstance(value, str) else ""
        return datetime.fromisoformat(s)
    except (ValueError, TypeError):
        return None
