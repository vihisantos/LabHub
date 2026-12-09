from pathlib import Path
import sys
import json

API_DIR = Path(__file__).resolve().parents[1]
if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))

from modules.chamados.photo_purge_event_refs import parse_photo_event_urls


def test_parses_json_array_of_urls():
    url = "https://res.cloudinary.com/example/a.jpg"
    assert parse_photo_event_urls(json.dumps([url])) == [url]


def test_empty_or_missing_value_preserves_empty_list_behavior():
    assert parse_photo_event_urls(None) == []
    assert parse_photo_event_urls("") == []
    assert parse_photo_event_urls("[]") == []


def test_legacy_single_data_url_is_skipped():
    assert parse_photo_event_urls('"data:image/png;base64,AAAA"') is None


def test_invalid_json_fails_closed():
    import pytest
    with pytest.raises(RuntimeError, match="ambiguous photo reference"):
        parse_photo_event_urls("{invalid")


def test_non_list_json_fails_closed():
    import pytest
    for raw in ('"https://example.com/photo.jpg"', "{}", "null", "123", "true"):
        with pytest.raises(RuntimeError, match="ambiguous photo reference"):
            parse_photo_event_urls(raw)


def test_non_string_list_item_fails_closed():
    import pytest
    with pytest.raises(RuntimeError, match="ambiguous photo reference"):
        parse_photo_event_urls('["https://example.com/photo.jpg", 7]')
