"""Boundary tests for shared integration services and legacy compatibility."""
import importlib.util
import sys
from pathlib import Path


REPO_ROOT = Path(__file__).resolve().parents[2]
API_ROOT = REPO_ROOT / "api"
LEGACY_MODULE_PATH = (
    REPO_ROOT / "src" / "apps" / "reservalab" / "api" / "upstash_redis.py"
)


def test_upstash_client_has_a_single_shared_implementation():
    api_root = str(API_ROOT)
    if api_root not in sys.path:
        sys.path.insert(0, api_root)

    from core.integrations import upstash_redis as shared

    spec = importlib.util.spec_from_file_location(
        "legacy_upstash_redis_boundary_test", LEGACY_MODULE_PATH
    )
    legacy = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(legacy)

    assert legacy.UpstashRedis is shared.UpstashRedis
    assert legacy.UpstashRedisError is shared.UpstashRedisError
    assert legacy.create_redis_client is shared.create_redis_client
    # Existing tests patch MODULE.requests.post; preserve that exact seam.
    assert legacy.requests is shared.requests



def test_notification_dispatcher_has_a_single_shared_implementation():
    import importlib.util

    api_root = str(API_ROOT)
    if api_root not in sys.path:
        sys.path.insert(0, api_root)

    from core.notifications import dispatcher as shared

    legacy_path = (
        REPO_ROOT / "src" / "apps" / "reservalab" / "api"
        / "notification_dispatcher.py"
    )
    spec = importlib.util.spec_from_file_location(
        "legacy_notification_dispatcher_boundary_test", legacy_path
    )
    legacy = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(legacy)

    assert legacy._retry_delay is shared._retry_delay
    assert legacy.publish_pending is shared.publish_pending
    assert legacy.process_pending is shared.process_pending
