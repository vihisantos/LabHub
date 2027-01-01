"""Compatibilidade temporária para imports legados de notification_tick.

A implementação global pertence a api.core.notifications.tick; o callback
específico de fotos pertence a api.modules.chamados.photo_purge_tick.
"""
from api.core.notifications.tick import *  # noqa: F401,F403
from api.core.notifications.tick import _publish_fixed_tick  # noqa: F401
from api.modules.chamados.photo_purge_tick import (  # noqa: F401
    PHOTO_PURGE_PATH,
    PHOTO_PURGE_URL,
    PHOTO_PURGE_BODY,
    PHOTO_PURGE_DRY_BODY,
    photo_purge_destination,
    verify_signed_photo_purge,
)
