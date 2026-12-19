"""Testes da política de inclusão de referências para expurgo de fotos."""

from pathlib import Path
import sys

API_ROOT = Path(__file__).resolve().parents[1]
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))

from modules.chamados.photo_purge_refs import add_photo_purge_reference


def test_adds_only_unambiguous_chamados_cloudinary_assets():
    refs = {}
    row = {"id": "ticket-1", "workspace_id": "ws-1"}

    add_photo_purge_reference(
        refs, "https://res.cloudinary.com/demo/image/upload/chamados/photo-1.jpg",
        "ticket-1", "chamados_tickets", row, "photo-1",
        lambda _url: "chamados/photo-1",
    )

    assert refs == {
        "chamados/photo-1": [
            ("https://res.cloudinary.com/demo/image/upload/chamados/photo-1.jpg",
             "ticket-1", "chamados_tickets", row, "photo-1")
        ]
    }


def test_ignores_non_cloudinary_urls_and_invalid_public_ids():
    refs = {}
    row = {"id": "ticket-1"}

    add_photo_purge_reference(
        refs, "https://example.com/photo.jpg", "ticket-1", "table", row, "raw",
        lambda _url: "chamados/photo",
    )
    for public_id in (None, "", "avatars/user", "estoque/item", "chamados/photo/extra",
                      "chamados/photo.jpg", "chamados/photo with spaces"):
        add_photo_purge_reference(
            refs, "https://res.cloudinary.com/demo/image/upload/photo.jpg",
            "ticket-1", "table", row, "raw", lambda _url, value=public_id: value,
        )

    assert refs == {}


def test_groups_multiple_references_by_the_same_public_id():
    refs = {}
    row_a, row_b = {"id": "a"}, {"id": "b"}

    for parent, row in (("a", row_a), ("b", row_b)):
        add_photo_purge_reference(
            refs, f"https://res.cloudinary.com/demo/{parent}.jpg",
            parent, "ticket_events", row, "[]", lambda _url: "chamados/shared",
        )

    assert len(refs["chamados/shared"]) == 2
