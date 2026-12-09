from pathlib import Path
import sys

API_DIR = Path(__file__).resolve().parents[1]
if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))

from modules.chamados.photo_purge_event_payload import remaining_event_photo_urls


def test_removes_only_urls_marked_as_removed():
    assert remaining_event_photo_urls(
        '["https://res.cloudinary.com/a/image/upload/chamados/one",'
        '"https://res.cloudinary.com/a/image/upload/chamados/two"]',
        {"https://res.cloudinary.com/a/image/upload/chamados/one"},
    ) == '["https://res.cloudinary.com/a/image/upload/chamados/two"]'


def test_preserves_original_order_and_unicode_serialization():
    assert remaining_event_photo_urls(
        '["https://example.com/keep","imagem-ação"]',
        set(),
    ) == '["https://example.com/keep", "imagem-ação"]'


def test_removing_all_urls_returns_empty_json_array():
    assert remaining_event_photo_urls('["one","two"]', {"one", "two"}) == "[]"


def test_duplicate_removed_url_entries_are_all_removed():
    assert remaining_event_photo_urls('["one","keep","one"]', {"one"}) == '["keep"]'
