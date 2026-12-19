"""Compatibility bridge for the legacy ReservaLab notification queue import."""
from __future__ import annotations

import sys
from pathlib import Path

_API_ROOT = Path(__file__).resolve().parents[4] / "api"
_api_root_text = str(_API_ROOT)
if _api_root_text not in sys.path:
    sys.path.insert(0, _api_root_text)

from core.notifications.queue import (  # noqa: E402
    DEFAULT_GROUP,
    DEFAULT_STREAM,
    NotificationQueue,
    NotificationQueueError,
)

__all__ = [
    "DEFAULT_GROUP",
    "DEFAULT_STREAM",
    "NotificationQueue",
    "NotificationQueueError",
]
