"""Ownership and compatibility checks for shared QStash tick helpers."""
import sys
from pathlib import Path

LEGACY_API_DIR = Path(__file__).resolve().parents[2] / "src" / "apps" / "reservalab" / "api"
if str(LEGACY_API_DIR) not in sys.path:
    sys.path.insert(0, str(LEGACY_API_DIR))


def test_legacy_notification_tick_reexports_core_implementation():
    import notification_tick as legacy
    from api.core.notifications import tick as core

    assert legacy.TICK_PATH == core.TICK_PATH
    assert legacy.TICK_BODY == core.TICK_BODY
    assert legacy.PERIODIC_BODY == core.PERIODIC_BODY
    assert legacy.tick_destination is core.tick_destination
    assert legacy.verify_signed_tick is core.verify_signed_tick
    assert legacy.request_tick_for_created_ticket is core.request_tick_for_created_ticket


def test_photo_purge_contract_is_owned_by_chamados_module():
    import notification_tick as legacy
    from api.modules.chamados import photo_purge_tick

    assert legacy.PHOTO_PURGE_PATH == photo_purge_tick.PHOTO_PURGE_PATH
    assert legacy.PHOTO_PURGE_BODY == photo_purge_tick.PHOTO_PURGE_BODY
    assert legacy.PHOTO_PURGE_DRY_BODY == photo_purge_tick.PHOTO_PURGE_DRY_BODY
    assert legacy.photo_purge_destination is photo_purge_tick.photo_purge_destination
    assert legacy.verify_signed_photo_purge is photo_purge_tick.verify_signed_photo_purge
