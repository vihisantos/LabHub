"""Testes da política isolada de rate limit do tracking público."""

from datetime import datetime, timezone
from pathlib import Path
import sys

import pytest

API_ROOT = Path(__file__).resolve().parents[1]
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))

from modules.chamados import tracking


@pytest.fixture(autouse=True)
def reset_tracking_rate_state():
    tracking._TRACKING_RATE_STORE.clear()
    yield
    tracking._TRACKING_RATE_STORE.clear()


def test_tracking_rate_limit_allows_exactly_the_configured_maximum():
    key = "192.0.2.10:token-hash"
    assert [
        tracking.check_tracking_rate_limit(key)
        for _ in range(tracking.TRACKING_RATE_MAX)
    ] == [True] * tracking.TRACKING_RATE_MAX
    assert tracking.check_tracking_rate_limit(key) is False


def test_tracking_rate_limit_isolates_ip_and_token_keys():
    assert tracking.check_tracking_rate_limit("192.0.2.10:hash-a") is True
    assert tracking.check_tracking_rate_limit("192.0.2.10:hash-b") is True
    assert tracking.check_tracking_rate_limit("192.0.2.11:hash-a") is True


def test_tracking_rate_limit_discards_entries_outside_window(monkeypatch):
    key = "192.0.2.10:token-hash"
    tracking._TRACKING_RATE_STORE[key] = [0.0] * tracking.TRACKING_RATE_MAX
    fixed_now = datetime.fromtimestamp(
        tracking.TRACKING_RATE_WINDOW + 1, timezone.utc
    )

    class FrozenDateTime:
        @staticmethod
        def now(_tz):
            return fixed_now

    monkeypatch.setattr(tracking, "datetime", FrozenDateTime)
    assert tracking.check_tracking_rate_limit(key) is True
    assert tracking._TRACKING_RATE_STORE[key] == [
        float(tracking.TRACKING_RATE_WINDOW + 1)
    ]
