import sys
from pathlib import Path

API_ROOT = Path(__file__).resolve().parents[1]
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))

from modules.admin.access import is_super_admin


def test_is_super_admin_accepts_true_flag():
    assert is_super_admin({"is_super_admin": True}) is True


def test_is_super_admin_rejects_false_flag():
    assert is_super_admin({"is_super_admin": False}) is False


def test_is_super_admin_rejects_missing_or_empty_user():
    assert is_super_admin({}) is False
    assert is_super_admin(None) is False


def test_is_super_admin_preserves_truthiness_semantics():
    assert is_super_admin({"is_super_admin": "true"}) is True
    assert is_super_admin({"is_super_admin": ""}) is False
