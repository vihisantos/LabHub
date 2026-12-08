"""Política de elegibilidade para retenção de fotos de Chamados."""

from datetime import datetime


def photo_purge_eligible(ticket, cutoff):
    """Indeferido has no closedAt; updatedAt is a conservative retention bound."""
    status = ticket.get('status')
    stamp = ticket.get('closedAt') if status == 'fechado' else ticket.get('updatedAt') if status == 'indeferido' else None
    try:
        dt = datetime.fromisoformat(str(stamp).replace('Z', '+00:00'))
        return dt.tzinfo is not None and dt < cutoff
    except (TypeError, ValueError):
        return False
