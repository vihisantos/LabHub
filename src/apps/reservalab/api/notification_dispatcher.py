"""Compatibility bridge for the shared notification dispatcher.

The canonical implementation lives in :mod:`core.notifications.dispatcher`.
Keep this path while legacy imports and tests are migrated.
"""
from pathlib import Path
import sys

_API_ROOT = str(Path(__file__).resolve().parents[4] / "api")
if _API_ROOT not in sys.path:
    sys.path.insert(0, _API_ROOT)

from core.notifications.dispatcher import (  # noqa: E402
    _retry_delay,
    process_pending,
    publish_pending,
)

__all__ = ["_retry_delay", "publish_pending", "process_pending"]
