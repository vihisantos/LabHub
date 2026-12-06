"""Guards the shared security core against re-coupling to ReservaLab.

The legacy module paths remain compatibility aliases while callers migrate.
"""
import sys
from pathlib import Path

API_DIR = Path(__file__).resolve().parents[1]
LEGACY_API_DIR = API_DIR.parent / "src" / "apps" / "reservalab" / "api"

for path in (str(API_DIR), str(LEGACY_API_DIR)):
    if path not in sys.path:
        sys.path.insert(0, path)


def test_legacy_auth_import_is_the_shared_core_module():
    from core.security import auth as shared_auth
    import auth as legacy_auth

    assert legacy_auth is shared_auth
    assert Path(shared_auth.__file__).resolve() == (
        API_DIR / "core" / "security" / "auth.py"
    ).resolve()


def test_legacy_rbac_import_is_the_shared_core_module():
    from core.security import rbac as shared_rbac
    import rbac as legacy_rbac

    assert legacy_rbac is shared_rbac
    assert Path(shared_rbac.__file__).resolve() == (
        API_DIR / "core" / "security" / "rbac.py"
    ).resolve()


def test_shared_rbac_depends_on_shared_auth_not_legacy_module():
    from core.security import rbac as shared_rbac
    from core.security import auth as shared_auth

    assert shared_rbac._auth_error is shared_auth._auth_error
    assert shared_rbac._forbidden is shared_auth._forbidden
