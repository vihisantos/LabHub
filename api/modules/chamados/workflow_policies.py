"""Políticas determinísticas do Workflow de Chamados.

Este módulo não acessa ambiente, banco, rede, QStash ou contexto Flask.
As regras de UUID, payload, elegibilidade e identidade do ciclo ficam
isoladas para manter a mesma semântica entre criação, reconciliação e workflow.
"""
import hashlib
import json
import uuid
from datetime import datetime, timezone


def _canonical_uuid(value) -> str:
    if not isinstance(value, str):
        raise ValueError("identificador inválido")
    result = str(uuid.UUID(value))
    if value.lower() != result:
        raise ValueError("identificador não canônico")
    return result


def parse_payload(payload) -> dict:
    """Aceitar apenas UUIDs internos e nenhum dado sensível no QStash."""
    if not isinstance(payload, dict):
        raise ValueError("payload inválido")
    if set(payload) != {"ticket_id", "workspace_id", "job_id"}:
        raise ValueError("campos não permitidos")
    return {
        "ticket_id": _canonical_uuid(payload.get("ticket_id")),
        "workspace_id": _canonical_uuid(payload.get("workspace_id")),
        "job_id": _canonical_uuid(payload.get("job_id")),
    }


def eligible_ticket(ticket) -> bool:
    return (
        isinstance(ticket, dict)
        and ticket.get("status") == "aberto"
        and not str(ticket.get("assignedToUserId") or "").strip()
    )


def _canonical_revision(value) -> str:
    """Normaliza o timestamp para que criação e reconciliação gerem o mesmo hash."""
    text = str(value or "")
    if not text:
        return ""
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return text
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc).isoformat(timespec="microseconds")


def cycle_key(ticket) -> str:
    """Chave estável do ciclo: primeira gravação vence, reabertura cria outra."""
    payload = parse_payload({
        "ticket_id": ticket.get("id"),
        "workspace_id": ticket.get("workspace_id"),
        "job_id": str(uuid.uuid4()),
    })
    # Mesma convenção de revisão de `_chamados_event_id` (api/app.py), com
    # estado atual incluído: reabertura/remoção de responsável trocam o ciclo
    # mesmo se o timestamp não for atualizado pelo banco.
    revision = _canonical_revision(
        ticket.get("updatedAt") or ticket.get("updated_at")
        or ticket.get("updated_at_iso") or ticket.get("statusUpdatedAt") or ""
    )
    state = json.dumps(
        {
            "status": str(ticket.get("status") or ""),
            "assignedToUserId": str(ticket.get("assignedToUserId") or ""),
        },
        sort_keys=True,
        ensure_ascii=False,
    )
    material = (
        f"{payload['ticket_id']}:{payload['workspace_id']}:{revision}:{state}"
    )
    return hashlib.sha256(material.encode("utf-8")).hexdigest()


def _rpc_scalar(value):
    """PostgREST devolve escalares como valor JSON simples."""
    if isinstance(value, list):
        value = value[0] if value else None
    if isinstance(value, dict):
        value = next(iter(value.values()), None)
    return value
