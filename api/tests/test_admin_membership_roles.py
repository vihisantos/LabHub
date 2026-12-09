import sys
from pathlib import Path

API_ROOT = Path(__file__).resolve().parents[1]
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))

from modules.admin.membership_roles import membership_role_slug


def test_membership_role_slug_maps_supported_roles():
    assert membership_role_slug('role-technician') == 'tec'
    assert membership_role_slug('role-viewer') == 'vis'
    assert membership_role_slug('role-admin') == 'adm'
    assert membership_role_slug('role-coordinator') == 'coordinator'
    assert membership_role_slug('role-lider') == 'lider'


def test_membership_role_slug_rejects_unknown_or_empty_roles():
    assert membership_role_slug('custom-role') is None
    assert membership_role_slug('') is None
    assert membership_role_slug(None) is None
    assert membership_role_slug(0) is None
