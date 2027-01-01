"""Autenticação estrita do tick QStash de notificações do LabHub.

O cron confiável processa a outbox, não gera lembretes indiscriminados.
Somente QStash pode chamar o endpoint; nunca incluir segredos na URL.
"""
from __future__ import annotations

import os
import re
import uuid
import time
import json

TICK_PATH = "/api/notifications/qstash/tick"
TICK_URL = f"https://labhub.capybaraholding.com.br{TICK_PATH}"
TICK_BODY = b'{"job":"labhub-notifications","version":1}'
PERIODIC_BODY = b'{"job":"labhub-notifications-periodic","version":1}'



def _verify_fixed_job(body, signature, destination, allowed_bodies, *, receiver_factory=None):
    if not destination or body not in allowed_bodies or not isinstance(signature, str) or not signature:
        return False
    current = os.environ.get("QSTASH_CURRENT_SIGNING_KEY", "").strip()
    following = os.environ.get("QSTASH_NEXT_SIGNING_KEY", "").strip()
    if not current or not following:
        raise RuntimeError("QStash signing keys not configured")
    if receiver_factory is None:
        from qstash import Receiver
        receiver_factory = Receiver
    verifier = receiver_factory(current_signing_key=current, next_signing_key=following)
    try:
        verifier.verify(body=body.decode("utf-8"), signature=signature, url=destination)
    except Exception:
        return False
    return True


def tick_destination():
    env = os.environ.get("VERCEL_ENV")
    if env == "production":
        return TICK_URL
    if env != "preview" or os.environ.get("LABHUB_PREVIEW_NOTIFICATION_TICK") != "1":
        return None
    host = os.environ.get("VERCEL_URL", "").strip()
    if not re.fullmatch(r"lab-[a-z0-9-]+-deltaf59592-3090\.vercel\.app", host):
        return None
    if os.environ.get("SUPABASE_URL", "").rstrip("/") != "https://pgmetdqsdjotdcifjivu.supabase.co":
        return None
    return f"https://{host}{TICK_PATH}"



def verify_signed_tick(body: bytes, signature: str, *, receiver_factory=None) -> bool:
    """Verify the exact signed notification jobs at the configured destination."""
    return _verify_fixed_job(
        body,
        signature,
        tick_destination(),
        (TICK_BODY, PERIODIC_BODY),
        receiver_factory=receiver_factory,
    )


def periodic_producers_enabled() -> bool:
    """One deployment-wide owner for scheduled notification producers.

    Default is legacy until the QStash schedule is prepared. Preview requires
    the existing trusted staging destination guard. Never switch on via a
    caller-supplied parameter.
    """
    return os.environ.get("LABHUB_QSTASH_PERIODIC_ENABLED") == "1" and bool(tick_destination())


def _publish_fixed_tick(deduplication_id: str, *, publish=None) -> bool:
    """Wake-up best-effort; PostgreSQL outbox + schedule handle recovery.

    The message contains only a fixed job type. No ticket, staff or patient
    details are sent to QStash. Production or explicitly enabled staging; signed by QStash on delivery.
    """
    destination = tick_destination()
    if not destination:
        return False
    token = os.environ.get("QSTASH_TOKEN", "").strip()
    if not token:
        return False

    preview = os.environ.get("VERCEL_ENV") == "preview"
    bypass = os.environ.get("VERCEL_AUTOMATION_BYPASS_SECRET", "").strip() if preview else ""
    if preview and not bypass:
        return False
    if preview:
        deduplication_id = "staging-" + deduplication_id
    http_client = None
    try:
        if publish is None:
            import httpx
            from qstash import QStash

            # Small bounded network attempt; never block ticket mutations
            # indefinitely if QStash is degraded.
            client = QStash(token=token, retry=False)
            http_client = httpx.Client(
                timeout=httpx.Timeout(2.5, connect=1.0)
            )
            client.http._client = http_client
            publish = client.message.publish

        publish(
            url=destination,
            body=TICK_BODY.decode("utf-8"),
            content_type="application/json",
            deduplication_id=deduplication_id,
            retries=1,
            timeout="20s",
            **({"headers": {"x-vercel-protection-bypass": bypass}} if preview else {}),
        )
        return True
    except Exception:
        return False
    finally:
        if http_client is not None:
            http_client.close()


def request_tick_for_created_ticket(ticket_id: str, *, publish=None) -> bool:
    """Wake the worker after BOTH the notification and workflow outboxes exist."""
    try:
        normalized = str(uuid.UUID(str(ticket_id)))
        if normalized != str(ticket_id):
            return False
    except (TypeError, ValueError, AttributeError):
        return False
    return _publish_fixed_tick(f"labhub-created-{normalized}", publish=publish)


def request_tick_for_chamados_event(event_id: str, *, publish=None) -> bool:
    """Wake the worker for an already-persisted claim/assignment/status event.

    The event id is already a SHA-256 digest, avoiding PII in the QStash
    deduplication header. Other modules and malformed IDs cannot schedule.
    """
    if not isinstance(event_id, str) or not re.fullmatch(r"chamados:[0-9a-f]{64}", event_id):
        return False
    return _publish_fixed_tick(f"labhub-event-{event_id[9:]}", publish=publish)


# A periodic heartbeat is written only by the signed PERIODIC_BODY handler,
# after every periodic producer, queue worker and workflow dispatch succeeds.
PERIODIC_HEARTBEAT_TTL_SECONDS = 900
PERIODIC_HEARTBEAT_MAX_AGE_SECONDS = 720


def periodic_heartbeat_key() -> str:
    prefix = "labhub:staging:" if os.environ.get("VERCEL_ENV") == "preview" else "labhub:"
    return prefix + "notifications:periodic-heartbeat:v1"


def record_periodic_heartbeat(redis_client, *, now=None) -> int:
    if redis_client is None:
        raise RuntimeError("Upstash Redis indisponível para heartbeat periódico")
    timestamp = int(time.time() if now is None else now)
    result = redis_client.set(
        periodic_heartbeat_key(), str(timestamp),
        ex=PERIODIC_HEARTBEAT_TTL_SECONDS,
    )
    if result not in ("OK", True):
        raise RuntimeError("não foi possível persistir heartbeat periódico")
    return timestamp


def periodic_heartbeat_age(redis_client, *, now=None):
    """Retorna idade em segundos; None significa heartbeat ausente/inválido."""
    if redis_client is None:
        raise RuntimeError("Upstash Redis indisponível para leitura do heartbeat")
    raw = redis_client.get(periodic_heartbeat_key())
    if raw is None:
        return None
    if isinstance(raw, (bytes, bytearray)):
        raw = raw.decode("ascii", errors="strict")
    try:
        timestamp = int(str(raw))
    except (TypeError, ValueError):
        return None
    current = int(time.time() if now is None else now)
    age = current - timestamp
    return age if age >= 0 else None

# Snapshot operacional de curta duração para o painel Admin (somente metadados).
OPERATIONAL_SNAPSHOT_TTL_SECONDS = 86400


def operational_snapshot_key() -> str:
    prefix = "labhub:staging:" if os.environ.get("VERCEL_ENV") == "preview" else "labhub:"
    return prefix + "notifications:operational-snapshot:v1"


def _safe_count(value):
    try:
        number = int(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return max(0, min(number, 1_000_000_000))


def record_operational_snapshot(redis_client, snapshot, *, now=None):
    """Persist a bounded, allowlisted health snapshot; never accepts arbitrary payloads."""
    if redis_client is None or not isinstance(snapshot, dict):
        raise RuntimeError("Redis indisponível para snapshot operacional")
    queue = snapshot.get("queue") if isinstance(snapshot.get("queue"), dict) else {}
    processed = queue.get("processed") if isinstance(queue.get("processed"), dict) else {}
    chamados = snapshot.get("chamados") if isinstance(snapshot.get("chamados"), dict) else {}
    periodic = snapshot.get("periodic") if isinstance(snapshot.get("periodic"), dict) else {}
    safe_periodic = {}
    for name in ("approval", "reservalab", "inventory"):
        item = periodic.get(name)
        if isinstance(item, dict):
            safe_periodic[name] = {
                key: _safe_count(item.get(key)) if key in ("checked", "found", "queued", "sent") else (
                    str(item.get(key))[:64] if key == "error" and item.get(key) else None
                )
                for key in ("checked", "found", "queued", "sent", "error")
                if key in item
            }
    safe = {
        "timestamp": int(time.time() if now is None else now),
        "status": "error" if snapshot.get("status") == "error" else "ok",
        "queue": {
            "status": str(queue.get("status") or "unknown")[:32],
            **{key: _safe_count(processed.get(key)) for key in ("fetched", "delivered", "failed", "retried", "acked")},
        },
        "chamados": {
            "enabled": bool(chamados.get("enabled")),
            **{key: _safe_count(chamados.get(key)) for key in ("claimed", "published", "retried", "dead", "reconciled")},
            "error": str(chamados.get("error"))[:64] if chamados.get("error") else None,
            "reconcile_error": str(chamados.get("reconcile_error"))[:64] if chamados.get("reconcile_error") else None,
        },
        "periodic": safe_periodic,
    }
    result = redis_client.set(
        operational_snapshot_key(),
        json.dumps(safe, separators=(",", ":"), sort_keys=True),
        ex=OPERATIONAL_SNAPSHOT_TTL_SECONDS,
    )
    if result not in ("OK", True):
        raise RuntimeError("não foi possível persistir snapshot operacional")
    return safe


def read_operational_snapshot(redis_client):
    """Read only the last bounded snapshot; malformed/expired data is absent."""
    if redis_client is None:
        raise RuntimeError("Redis indisponível para leitura do snapshot operacional")
    raw = redis_client.get(operational_snapshot_key())
    if raw is None:
        return None
    if isinstance(raw, (bytes, bytearray)):
        raw = raw.decode("utf-8", errors="strict")
    try:
        value = json.loads(str(raw))
    except (TypeError, ValueError):
        return None
    return value if isinstance(value, dict) else None

