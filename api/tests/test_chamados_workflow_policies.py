"""Cobertura das políticas puras do Workflow de Chamados."""
import pathlib
import sys

import pytest

API_ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(API_ROOT))

from modules.chamados import workflow_policies as policies  # noqa: E402


TICKET_ID = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa"
WORKSPACE_ID = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb"
JOB_ID = "cccccccc-cccc-4ccc-cccc-cccccccccccc"


def ticket(**updates):
    value = {
        "id": TICKET_ID,
        "workspace_id": WORKSPACE_ID,
        "status": "aberto",
        "assignedToUserId": "",
        "updatedAt": "2026-11-21T03:00:00+00:00",
    }
    value.update(updates)
    return value


def test_payload_accepts_only_three_canonical_internal_uuids():
    assert policies.parse_payload({
        "ticket_id": TICKET_ID,
        "workspace_id": WORKSPACE_ID,
        "job_id": JOB_ID,
    }) == {
        "ticket_id": TICKET_ID,
        "workspace_id": WORKSPACE_ID,
        "job_id": JOB_ID,
    }


@pytest.mark.parametrize("payload", [
    None,
    [],
    {"ticket_id": TICKET_ID, "workspace_id": WORKSPACE_ID},
    {
        "ticket_id": TICKET_ID,
        "workspace_id": WORKSPACE_ID,
        "job_id": JOB_ID,
        "email": "nao-pode-entrar@example.com",
    },
])
def test_payload_rejects_wrong_shape_or_extra_fields(payload):
    with pytest.raises(ValueError):
        policies.parse_payload(payload)


@pytest.mark.parametrize("value", [
    None,
    123,
    "",
    "not-a-uuid",
    "0" * 32,
])
def test_uuid_rejects_invalid_values(value):
    with pytest.raises(ValueError):
        policies._canonical_uuid(value)


def test_uuid_normalizes_uppercase_to_legacy_canonical_form():
    assert policies._canonical_uuid(TICKET_ID.upper()) == TICKET_ID


def test_eligibility_requires_open_and_unassigned_ticket():
    assert policies.eligible_ticket(ticket()) is True
    assert policies.eligible_ticket(ticket(status="resolvido")) is False
    assert policies.eligible_ticket(ticket(assignedToUserId=" technician ")) is False
    assert policies.eligible_ticket(None) is False


def test_revision_normalization_preserves_instant_and_microseconds():
    assert policies._canonical_revision("2026-11-21T03:00:00Z") == (
        "2026-11-21T03:00:00.000000+00:00"
    )
    assert policies._canonical_revision("2026-11-21T00:00:00-03:00") == (
        "2026-11-21T03:00:00.000000+00:00"
    )
    assert policies._canonical_revision("timestamp legado") == "timestamp legado"
    assert policies._canonical_revision(None) == ""


def test_cycle_key_is_stable_and_changes_with_revision_or_state():
    baseline = policies.cycle_key(ticket())
    assert policies.cycle_key(ticket()) == baseline
    assert len(baseline) == 64
    assert all(char in "0123456789abcdef" for char in baseline)
    assert policies.cycle_key(ticket(
        updatedAt="2026-11-21T03:10:00+00:00"
    )) != baseline
    assert policies.cycle_key(ticket(status="resolvido")) != baseline
    assert policies.cycle_key(ticket(assignedToUserId="technician")) != baseline


def test_rpc_scalar_handles_postgrest_scalar_shapes():
    assert policies._rpc_scalar("value") == "value"
    assert policies._rpc_scalar(["value", "ignored"]) == "value"
    assert policies._rpc_scalar([]) is None
    assert policies._rpc_scalar({"result": "value"}) == "value"
    assert policies._rpc_scalar({}) is None
