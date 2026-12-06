"""Compatibility bridge for legacy imports of the shared Upstash client.

The implementation lives in api/core/integrations. Keep this module because
older callers and tests still load this exact path directly.
"""
from __future__ import annotations

import sys
from pathlib import Path

import requests  # Preserve the legacy monkeypatch point used by tests/callers.

_API_ROOT = Path(__file__).resolve().parents[4] / "api"
_api_root_text = str(_API_ROOT)
if _api_root_text not in sys.path:
    sys.path.insert(0, _api_root_text)

from core.integrations.upstash_redis import (  # noqa: E402
    UpstashRedis,
    UpstashRedisError,
    create_redis_client,
)

__all__ = ["UpstashRedis", "UpstashRedisError", "create_redis_client", "requests"]
