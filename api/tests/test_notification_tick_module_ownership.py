"""Ownership and compatibility checks for shared QStash tick helpers."""
import sys
from pathlib import Path

LEGACY_API_DIR = Path(__file__).resolve().parents[2] / "src" / "apps" / "reservalab" / "api"
if str(LEGACY_API_DIR) not in sys.path:
    sys.path.insert(0, str(LEGACY_API_DIR))


def test_legacy_notification_tick_reexports_core_implementation():
    import notification_tick as legacy
    from api.core.notifications import tick as core

    for name in (
        "TICK_PATH",
        "TICK_URL",
        "TICK_BODY",
        "PERIODIC_BODY",
        "PERIODIC_HEARTBEAT_TTL_SECONDS",
        "PERIODIC_HEARTBEAT_MAX_AGE_SECONDS",
        "tick_destination",
        "verify_signed_tick",
        "periodic_producers_enabled",
        "periodic_heartbeat_key",
        "periodic_heartbeat_age",
        "record_periodic_heartbeat",
        "OPERATIONAL_SNAPSHOT_TTL_SECONDS",
        "operational_snapshot_key",
        "record_operational_snapshot",
        "read_operational_snapshot",
        "request_tick_for_created_ticket",
        "request_tick_for_chamados_event",
    ):
        assert getattr(legacy, name) is getattr(core, name) or getattr(legacy, name) == getattr(core, name)

    assert legacy._publish_fixed_tick is core._publish_fixed_tick


def test_photo_purge_contract_is_owned_by_chamados_module():
    import notification_tick as legacy
    from api.modules.chamados import photo_purge_tick

    for name in (
        "PHOTO_PURGE_PATH",
        "PHOTO_PURGE_URL",
        "PHOTO_PURGE_BODY",
        "PHOTO_PURGE_DRY_BODY",
        "photo_purge_destination",
        "verify_signed_photo_purge",
    ):
        assert getattr(legacy, name) is getattr(photo_purge_tick, name)
