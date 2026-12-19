"""Testes unitários da política de elegibilidade para atender Chamados."""

from pathlib import Path
import sys

API_ROOT = Path(__file__).resolve().parents[1]
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))

from modules.chamados.ownership import eligible_to_attend


def test_eligibility_fails_closed_without_profile_or_workspace():
    def unexpected_lookup(*_args):
        raise AssertionError("RBAC não deveria ser consultado")

    assert eligible_to_attend("", "ws-1", False, unexpected_lookup) is False
    assert eligible_to_attend("user-1", "", False, unexpected_lookup) is False


def test_eligibility_delegates_ticket_claim_to_rbac():
    calls = []

    def can_claim(actor, workspace_id, action, scope):
        calls.append((actor, workspace_id, action, scope))
        return True

    assert eligible_to_attend("user-1", "ws-1", False, can_claim) is True
    assert calls == [
        ({"id": "user-1", "is_super_admin": False}, "ws-1", "ticket.claim", "workspace")
    ]


def test_eligibility_preserves_super_admin_context_and_denial():
    calls = []

    def deny(actor, workspace_id, action, scope):
        calls.append(actor)
        return False

    assert eligible_to_attend("admin-1", "ws-1", True, deny) is False
    assert calls == [{"id": "admin-1", "is_super_admin": True}]
