from datetime import datetime, timezone, timedelta
from pathlib import Path
from unittest.mock import Mock
import sys

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src/apps/reservalab/api"))
from notification_periodic import due_inventory_check, run_inventory_check

NOW = datetime(2026, 11, 24, 10, 0, tzinfo=timezone(timedelta(hours=-3)))

@pytest.mark.parametrize("minute,expected", [(0, "stock-loans"), (4, "stock-loans"), (5, None),
    (15, "pcare-parts"), (30, "stock-expiry"), (45, "pcare-maint"), (55, None)])
def test_staggered_slots(minute, expected):
    assert due_inventory_check(NOW.replace(minute=minute)) == expected

@pytest.mark.parametrize("kind,fields,module,context", [
    ("stock-loans", {"itemName": "Item", "expectedReturnAt": "2026-11-23T12:00:00Z"}, "stock", "overdue"),
    ("stock-expiry", {"name": "Item", "expiresAt": "2026-12-01T12:00:00Z"}, "stock", "stock-expiry"),
    ("pcare-parts", {"name": "Peça", "quantity": 1, "minQuantity": 5}, "pc-care", "pcare-part"),
    ("pcare-maint", {"pcNumber": "PC", "scheduledDate": "2026-11-25"}, "pc-care", "pcare-maint"),
])
def test_campus_scope_and_idempotency(kind, fields, module, context):
    read = Mock(return_value=[{"id": "one", "workspace_id": "ws-a", **fields},
                              {"id": "two", "workspace_id": None, **fields}])
    enqueue = Mock(return_value="queued")
    result = run_inventory_check(kind, NOW, read=read, enqueue=enqueue)
    assert result["queued"] == 1 and result["failures"] == 1
    assert enqueue.call_args.kwargs["workspace_id"] == "ws-a"
    assert enqueue.call_args.kwargs["module"] == module
    assert enqueue.call_args.kwargs["context"] == context
    event_id = enqueue.call_args.args[0]
    enqueue.return_value = "duplicate"
    assert run_inventory_check(kind, NOW, read=read, enqueue=enqueue)["queued"] == 0
    assert enqueue.call_args.args[0] == event_id
    enqueue.return_value = None
    assert run_inventory_check(kind, NOW, read=read, enqueue=enqueue)["failures"] == 2

def test_real_case_sensitive_stock_filters():
    read = Mock(return_value=[])
    run_inventory_check("stock-loans", NOW, read=read, enqueue=Mock())
    params = read.call_args.args[2]
    assert params["returnedAt"] == "is.null"
    assert params["deletedAt"] == "is.null"
    assert "expectedReturnAt" in params

@pytest.mark.parametrize("kind,fields,expected_title,expected_message", [
    ("stock-loans", {"itemName": "Projetor", "borrowedBy": "Ana",
                     "expectedReturnAt": "2026-11-23T12:00:00Z"},
     "Prazo de devolução: Projetor", "Emprestado para Ana — Vence 23/11/2026"),
    ("stock-expiry", {"name": "HDMI", "expiresAt": "2026-12-01"},
     "Validade próxima", "HDMI vence em 7 dias (01/12/2026)"),
    ("stock-expiry", {"name": "Bateria", "expiresAt": "2026-11-24"},
     "Validade próxima", "Bateria vence hoje"),
    ("stock-expiry", {"name": "Cabo", "expiresAt": "2026-11-20"},
     "Item vencido", "Cabo venceu em 20/11/2026"),
    ("pcare-parts", {"name": "Memória RAM", "quantity": 1, "minQuantity": 4},
     "🔧 Estoque baixo: Memória RAM", "Quantidade: 1 | Mínimo: 4"),
    ("pcare-maint", {"pcNumber": "PC-12", "labName": "Lab 2",
                     "type": "Preventiva", "scheduledDate": "2026-11-25"},
     "🔧 Manutenção: PC-12", "Lab 2 — Preventiva — 25/11/2026"),
])
def test_periodic_occurrences_use_standard_module_messages(
    kind, fields, expected_title, expected_message,
):
    enqueue = Mock(return_value="queued")
    result = run_inventory_check(
        kind, NOW,
        read=Mock(return_value=[{"id": "item-1", "workspace_id": "ws-a", **fields}]),
        enqueue=enqueue,
    )
    assert result["queued"] == 1
    assert enqueue.call_args.args[1:3] == (expected_title, expected_message)


def test_no_low_stock_no_notification():
    enqueue = Mock()
    run_inventory_check("pcare-parts", NOW, read=Mock(return_value=[
        {"id": "one", "workspace_id": "ws-a", "quantity": 5, "minQuantity": 5},
    ]), enqueue=enqueue)
    enqueue.assert_not_called()


def test_keyset_continuation_advances_beyond_first_page(monkeypatch):
    import notification_periodic as periodic
    monkeypatch.setattr(periodic, "PAGE_LIMIT", 2)
    rows = [{"id": f"part-{i}", "workspace_id": "ws-a", "quantity": 0, "minQuantity": 1}
            for i in range(5)]
    def read(schema, table, params):
        lower = params.get("id", "gt.")[3:]
        return [r for r in rows if r["id"] > lower][:params["limit"]]
    enqueue = Mock(return_value="queued")
    first = run_inventory_check("pcare-parts", NOW, read=read, enqueue=enqueue)
    second = run_inventory_check("pcare-parts", NOW, read=read, enqueue=enqueue, cursor=first["next_cursor"])
    third = run_inventory_check("pcare-parts", NOW, read=read, enqueue=enqueue, cursor=second["next_cursor"])
    assert first["next_cursor"] == "part-1"
    assert second["next_cursor"] == "part-3"
    assert third["complete"] is True and third["next_cursor"] is None
    assert enqueue.call_count == 5
    assert len({call.args[0] for call in enqueue.call_args_list}) == 5


def test_failed_enqueue_preserves_inventory_cursor(monkeypatch):
    import notification_periodic as periodic
    monkeypatch.setattr(periodic, "PAGE_LIMIT", 1)
    result = run_inventory_check("pcare-parts", NOW, cursor="part-0", read=Mock(return_value=[
        {"id": "part-1", "workspace_id": "ws-a", "quantity": 0, "minQuantity": 1},
    ]), enqueue=Mock(return_value=None))
    assert result["next_cursor"] == "part-0"
    assert result["complete"] is False and result["failures"] == 1


def test_revalidate_inventory_uses_same_identity_and_fresh_scope():
    from notification_periodic import revalidate_inventory_event
    item = "b394e6e1-b6e8-442c-aa99-c76c37ec3303"
    workspace = "839ebf30-bbdf-46b7-859b-bffaf8c21f37"
    row = {"id": item, "workspace_id": workspace, "name": "Peça",
           "quantity": 1, "minQuantity": 5}
    enqueue = Mock(return_value="queued")
    run_inventory_check("pcare-parts", NOW, read=Mock(return_value=[row]), enqueue=enqueue)
    event_id = enqueue.call_args.args[0]
    payload = {**enqueue.call_args.kwargs}
    read = Mock(return_value=[row])
    assert revalidate_inventory_event(event_id, payload, NOW, read=read) == (
        "🔧 Estoque baixo: Peça", "Quantidade: 1 | Mínimo: 5")
    assert read.call_args.args[2]["id"] == "eq." + item
    assert read.call_args.args[2]["workspace_id"] == "eq." + workspace
    read.return_value = [{**row, "quantity": 5}]
    assert revalidate_inventory_event(event_id, payload, NOW, read=read) is None
    read.return_value = []
    assert revalidate_inventory_event(event_id, payload, NOW, read=read) is None
    read.return_value = [{**row, "workspace_id": item}]
    with pytest.raises(RuntimeError, match="scope mismatch"):
        revalidate_inventory_event(event_id, payload, NOW, read=read)
