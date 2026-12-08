"""Testes da leitura paginada de referências de fotos de Chamados."""

from pathlib import Path
import sys

API_ROOT = Path(__file__).resolve().parents[1]
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))

from modules.chamados.photo_purge_read import read_photo_references


class Response:
    def __init__(self, page, ok=True):
        self._page = page
        self.ok = ok

    def json(self):
        return self._page


def test_reads_pages_in_order_until_snapshot_is_complete():
    calls = []

    def get(url, **kwargs):
        calls.append((url, kwargs))
        offset = kwargs["params"]["offset"]
        return Response([{"id": offset + i} for i in range(500)] if offset == 0 else [{"id": 500}])

    rows = read_photo_references(
        "chamados_tickets", {"select": "id"}, base_url="https://db.example",
        headers={"Authorization": "Bearer test"}, get=get,
    )

    assert len(rows) == 501
    assert [call[1]["params"]["offset"] for call in calls] == [0, 500]
    assert all(call[1]["params"]["limit"] == 500 for call in calls)
    assert all(call[1]["timeout"] == 15 for call in calls)


def test_fails_closed_when_a_page_request_fails_or_is_invalid():
    def failed(*_args, **_kwargs):
        return Response([], ok=False)

    def invalid(*_args, **_kwargs):
        return Response({"unexpected": "object"})

    for get in (failed, invalid):
        try:
            read_photo_references(
                "photos", {}, base_url="https://db.example", headers={}, get=get,
            )
        except RuntimeError:
            pass
        else:
            raise AssertionError("A leitura inválida deveria interromper o processo")


def test_rejects_scan_that_reaches_the_hard_limit():
    def full_page(*_args, **_kwargs):
        return Response([{"id": 1}] * 500)

    try:
        read_photo_references(
            "photos", {}, base_url="https://db.example", headers={}, get=full_page,
        )
    except RuntimeError as exc:
        assert str(exc) == "photo reference scan limit exceeded"
    else:
        raise AssertionError("O limite de varredura deveria ser aplicado")
