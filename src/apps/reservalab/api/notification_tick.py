"""Compatibilidade temporária para imports legados de notification_tick.

A implementação global pertence a api.core.notifications.tick; o callback
específico de fotos pertence a api.modules.chamados.photo_purge_tick.
"""
from api.core.notifications.tick import (
    PERIODIC_BODY,
    PERIODIC_HEARTBEAT_MAX_AGE_SECONDS,
    PERIODIC_HEARTBEAT_TTL_SECONDS,
    TICK_BODY,
    TICK_PATH,
    TICK_URL,
    periodic_heartbeat_age,
    operational_snapshot_key,
    record_operational_snapshot,
    read_operational_snapshot,
    periodic_heartbeat_key,
    periodic_producers_enabled,
    record_periodic_heartbeat,
    request_tick_for_chamados_event,
    request_tick_for_created_ticket,
    tick_destination,
    verify_signed_tick,
    _publish_fixed_tick,
)
from api.modules.chamados.photo_purge_tick import (
    PHOTO_PURGE_BODY,
    PHOTO_PURGE_DRY_BODY,
    PHOTO_PURGE_PATH,
    PHOTO_PURGE_URL,
    photo_purge_destination,
    verify_signed_photo_purge,
)
