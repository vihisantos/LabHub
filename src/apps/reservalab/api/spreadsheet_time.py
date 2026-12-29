"""Pure parsing helpers for ReservaLab spreadsheet time values."""

import re


def parse_horario_inicio(horario):
    """Return the start time in minutes after midnight, or None if invalid."""
    if not horario:
        return None
    s = str(horario).strip().lower()
    # Keep the existing accepted interval separators and input formats.
    parts = re.split(r'\s+(?:até|ate|as|às|a)\s+|(?:\s+-\s+)|-', s)
    s = parts[0].strip() if parts else s
    match = re.match(r'^(\d{1,2})(?:\s*[:h]\s*(\d{2}))?', s)
    if match:
        hora = int(match.group(1))
        minuto = int(match.group(2)) if match.group(2) else 0
        return hora * 60 + minuto
    return None


def parse_horario_fim(horario):
    """Return the interval end in minutes; standalone times have no end."""
    if not horario:
        return None
    s = str(horario).strip().lower()
    if not re.search(r'\s+(?:até|ate|as|às|a)\s+|(?:\s+-\s+)|-', s):
        return None
    parts = re.split(r'\s+(?:até|ate|as|às|a)\s+|(?:\s+-\s+)|-', s)
    s = parts[-1].strip() if parts else s
    match = re.match(r'^(\d{1,2})(?:\s*[:h]\s*(\d{2}))?', s)
    if match:
        hora = int(match.group(1))
        minuto = int(match.group(2)) if match.group(2) else 0
        return hora * 60 + minuto
    return None
