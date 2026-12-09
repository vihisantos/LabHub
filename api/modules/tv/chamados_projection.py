"""Projeções puras e seguras do snapshot de Chamados exibido na TV."""

from core.utils.datetime import parse_iso as _parse_iso


_CHAMADOS_ACTIVE_STATUSES = ("aberto", "a_caminho", "em_atendimento")
_CHAMADOS_HIGH_PRIORITIES = ("alta", "urgente")


def project_tv_ticket(row: dict) -> dict:
    """Serializa um chamado para a TV usando somente campos explicitamente seguros.

    Campos pessoais, descrição livre, fotos, identificadores internos e
    metadados operacionais ficam fora da resposta por design.
    """
    return {
        "ticketNumber": row.get("ticketNumber"),
        "roomName": row.get("roomName") or "",
        "problemArea": row.get("problemArea") or "",
        "problemCategory": row.get("problemCategory") or "",
        "priority": row.get("priority") or "normal",
        "status": row.get("status") or "aberto",
        "createdAt": row.get("createdAt"),
        "resolvedAt": row.get("resolvedAt"),
    }


def summarize_tv_chamados(active_rows: list, window_rows: list) -> dict:
    """Calcula contagens e métricas agregadas sem expor dados individuais."""
    open_count = sum(1 for ticket in active_rows if ticket.get("status") == "aberto")
    in_progress = sum(
        1 for ticket in active_rows
        if ticket.get("status") in _CHAMADOS_ACTIVE_STATUSES[1:]
    )
    high_priority = sum(
        1 for ticket in active_rows
        if ticket.get("priority") in _CHAMADOS_HIGH_PRIORITIES
    )

    resolution_total_s = 0.0
    resolution_count = 0
    rating_sum = 0.0
    rating_count = 0
    for ticket in window_rows:
        if ticket.get("resolvedAt") and ticket.get("createdAt"):
            created = _parse_iso(ticket["createdAt"], "createdAt")
            resolved = _parse_iso(ticket["resolvedAt"], "resolvedAt")
            if created and resolved:
                resolution_total_s += max(0.0, (resolved - created).total_seconds())
                resolution_count += 1
        rating = ticket.get("feedbackRating")
        if rating:
            try:
                rating_sum += float(rating)
                rating_count += 1
            except (TypeError, ValueError):
                pass

    return {
        "total": len(active_rows),
        "open": open_count,
        "inProgress": in_progress,
        "highPriority": high_priority,
        "avgResolutionHours": (
            round(resolution_total_s / resolution_count / 3600, 1)
            if resolution_count else None
        ),
        "satisfaction": round(rating_sum / rating_count, 2) if rating_count else None,
    }
