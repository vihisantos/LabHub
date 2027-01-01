"""Sanitized operational health snapshots stored in Redis with bounded TTL."""
import json
import sys
from pathlib import Path

LEGACY_API_DIR = Path(__file__).resolve().parents[2] / "src" / "apps" / "reservalab" / "api"
if str(LEGACY_API_DIR) not in sys.path:
    sys.path.insert(0, str(LEGACY_API_DIR))

from api.core.notifications.tick import (
    OPERATIONAL_SNAPSHOT_TTL_SECONDS,
    operational_snapshot_key,
    read_operational_snapshot,
    record_operational_snapshot,
)


class FakeRedis:
    def __init__(self):
        self.values = {}
        self.expirations = {}

    def set(self, key, value, ex=None):
        self.values[key] = value
        self.expirations[key] = ex
        return "OK"

    def get(self, key):
        return self.values.get(key)


def test_operational_snapshot_is_allowlisted_and_excludes_sensitive_fields(monkeypatch):
    monkeypatch.setenv("VERCEL_ENV", "production")
    redis = FakeRedis()
    record_operational_snapshot(redis, {
        "status": "ok",
        "queue": {
            "status": "ok",
            "processed": {"fetched": 4, "delivered": 3, "failed": 1, "ticket_id": "must-not-leak"},
            "payload": "private",
        },
        "chamados": {
            "enabled": True, "claimed": 2, "published": 1,
            "error": "ValueError", "ticket_id": "must-not-leak",
        },
        "periodic": {"approval": {"checked": 3, "queued": 1, "sent": 1}},
        "recipient": "private@example.com",
    }, now=1234)

    stored = redis.values[operational_snapshot_key()]
    assert redis.expirations[operational_snapshot_key()] == OPERATIONAL_SNAPSHOT_TTL_SECONDS
    assert "must-not-leak" not in stored
    assert "private@example.com" not in stored
    assert "payload" not in stored
    snapshot = json.loads(stored)
    assert snapshot["timestamp"] == 1234
    assert snapshot["status"] == "ok"
    assert snapshot["queue"]["delivered"] == 3
    assert snapshot["chamados"]["claimed"] == 2
    assert snapshot["periodic"]["approval"]["queued"] == 1


def test_operational_snapshot_reader_handles_bytes_and_invalid_json(monkeypatch):
    monkeypatch.setenv("VERCEL_ENV", "preview")
    redis = FakeRedis()
    assert operational_snapshot_key().startswith("labhub:staging:")
    redis.values[operational_snapshot_key()] = b'{"status":"ok"}'
    assert read_operational_snapshot(redis) == {"status": "ok"}
    redis.values[operational_snapshot_key()] = b"not-json"
    assert read_operational_snapshot(redis) is None


def test_operational_snapshot_requires_redis():
    import pytest
    with pytest.raises(RuntimeError):
        record_operational_snapshot(None, {"status": "ok"})
    with pytest.raises(RuntimeError):
        read_operational_snapshot(None)
