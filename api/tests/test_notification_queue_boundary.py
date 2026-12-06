"""Boundary tests for notification queue extraction."""
import importlib.util
import sys
from pathlib import Path


REPO_ROOT = Path(__file__).resolve().parents[2]
API_ROOT = REPO_ROOT / "api"
LEGACY_MODULE_PATH = (
    REPO_ROOT / "src" / "apps" / "reservalab" / "api" / "notification_queue.py"
)


def test_notification_queue_legacy_path_reexports_shared_implementation():
    api_root = str(API_ROOT)
    if api_root not in sys.path:
        sys.path.insert(0, api_root)

    from core.notifications import queue as shared

    spec = importlib.util.spec_from_file_location(
        "legacy_notification_queue_boundary_test", LEGACY_MODULE_PATH
    )
    legacy = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(legacy)

    assert legacy.NotificationQueue is shared.NotificationQueue
    assert legacy.NotificationQueueError is shared.NotificationQueueError
    assert legacy.DEFAULT_STREAM == shared.DEFAULT_STREAM
    assert legacy.DEFAULT_GROUP == shared.DEFAULT_GROUP
