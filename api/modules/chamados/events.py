"""Helpers de identidade para eventos do módulo Chamados."""

import hashlib
import json


def event_id(event_type, ticket, discriminator=""):
    """Gera um ID estável para um evento na revisão atual do chamado."""
    ticket_id = str(ticket.get("id") or "").strip()
    revision = (
        ticket.get("updatedAt") or ticket.get("updated_at")
        or ticket.get("updated_at_iso") or ticket.get("statusUpdatedAt")
        or discriminator or json.dumps(
            {k: ticket.get(k) for k in ("status", "assignedToUserId", "statusNote")},
            sort_keys=True, ensure_ascii=False,
        )
    )
    material = f"chamados:{event_type}:{ticket_id}:{revision}:{discriminator}"
    return "chamados:" + hashlib.sha256(material.encode("utf-8")).hexdigest()


from datetime import datetime, timezone


def parse_event_datetime(value) -> datetime | None:
    """Converte createdAt em datetime aware UTC; valores inválidos retornam None."""
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        dt = datetime.fromisoformat(value.strip().replace('Z', '+00:00'))
    except (TypeError, ValueError):
        return None
    if dt.tzinfo is None:
        return None
    return dt.astimezone(timezone.utc)


def status_tie_is_ambiguous(rows: list[dict]) -> bool:
    """Detecta empate terminal/aberto sem terminal posterior que resolva a ordem."""
    closed_statuses = {'resolvido', 'fechado', 'indeferido'}
    kinds_by_timestamp: dict[datetime, set[str]] = {}
    for row in rows:
        status = str(row.get('newStatus') or '').strip() or None
        at = row.get('createdAt')
        if not isinstance(at, datetime) or at.tzinfo is None:
            continue
        if status in closed_statuses:
            kinds_by_timestamp.setdefault(at, set()).add('terminal')
        elif status == 'aberto':
            kinds_by_timestamp.setdefault(at, set()).add('aberto')
    for at, kinds in kinds_by_timestamp.items():
        if kinds != {'terminal', 'aberto'}:
            continue
        if any(later_at > at and 'terminal' in later_kinds
               for later_at, later_kinds in kinds_by_timestamp.items()):
            continue
        return True
    return False


def interpret_event_status(raw: dict, known_statuses, legacy_status_by_content) -> str | None:
    """Interpreta status explícito ou conteúdo legado usando allowlists injetadas."""
    status_raw = raw.get('newStatus')
    if status_raw is None:
        content = str(raw.get('content') or '').strip()
        return legacy_status_by_content.get(content)
    if not isinstance(status_raw, str):
        return None
    status = status_raw.strip().lower()
    return status if status in known_statuses else None


def normalize_event_row(raw: dict, ticket_id: str, *, known_statuses,
                        legacy_status_by_content, logger) -> dict | None:
    """Valida e normaliza uma linha de ticket_events; None indica histórico inconclusivo."""
    if not isinstance(raw, dict):
        return None
    event_id = raw.get('id')
    created_at = parse_event_datetime(raw.get('createdAt'))
    if not isinstance(event_id, str) or not event_id or created_at is None:
        return None
    status = interpret_event_status(raw, known_statuses, legacy_status_by_content)
    if status is None:
        logger.warning(
            "[chamados-reminder] status de evento não interpretável em %s: %r",
            ticket_id, raw.get('newStatus'),
        )
        return None
    return {'id': event_id, 'newStatus': status, 'createdAt': created_at}
