import sys
from pathlib import Path

API_ROOT = Path(__file__).resolve().parents[1]
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))

from modules.admin.audit import actor_display_name


def test_actor_display_name_prefers_name():
    assert actor_display_name({"name": "Maria", "id": "user-1"}) == "Maria"


def test_actor_display_name_falls_back_to_id():
    assert actor_display_name({"id": "user-1"}) == "user-1"


def test_actor_display_name_uses_legacy_unknown_fallback():
    assert actor_display_name({}) == "desconhecido"
    assert actor_display_name(None) == "desconhecido"


def test_actor_display_name_preserves_truthiness_fallback():
    assert actor_display_name({"name": "", "id": "user-1"}) == "user-1"
    assert actor_display_name({"name": "", "id": ""}) == "desconhecido"
