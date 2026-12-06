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
