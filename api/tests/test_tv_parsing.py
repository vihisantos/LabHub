from datetime import date, datetime
from io import BytesIO
from pathlib import Path
import sys

from openpyxl import Workbook

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from modules.tv.parsing import (
    TV_SOURCE_PARSE_ROW_CAP,
    _tv_normalize_header,
    _tv_parse_date,
    _tv_parse_events_xlsx,
    iso_duration_to_seconds,
    parse_youtube_url,
)


def _xlsx(rows):
    workbook = Workbook()
    sheet = workbook.active
    for row in rows:
        sheet.append(row)
    buffer = BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def test_iso_duration_to_seconds_preserves_supported_units():
    assert iso_duration_to_seconds("PT1H2M3S") == 3723
    assert iso_duration_to_seconds("PT15M") == 900
    assert iso_duration_to_seconds("PT8S") == 8
    assert iso_duration_to_seconds("PT0S") == 0


def test_iso_duration_to_seconds_rejects_invalid_or_oversized_values():
    assert iso_duration_to_seconds(None) == 0
    assert iso_duration_to_seconds("P1D") == 0
    assert iso_duration_to_seconds("PT" + "1" * 21 + "S") == 0


def test_parse_youtube_url_supports_video_and_playlist_forms():
    assert parse_youtube_url("https://www.youtube.com/watch?v=abc") == {
        "type": "video", "videoId": "abc"
    }
    assert parse_youtube_url("https://youtube.com/watch?v=abc&list=PL123") == {
        "type": "playlist", "videoId": "abc", "playlistId": "PL123"
    }
    assert parse_youtube_url("https://youtu.be/abc?t=30") == {
        "type": "video", "videoId": "abc"
    }
    assert parse_youtube_url("https://youtube.com/playlist?list=PL123") == {
        "type": "playlist", "playlistId": "PL123"
    }


def test_parse_youtube_url_rejects_other_hosts_and_invalid_input():
    assert parse_youtube_url("https://example.com/watch?v=abc") is None
    assert parse_youtube_url("not a url") is None
    assert parse_youtube_url(None) is None


def test_tv_header_and_date_normalization():
    assert _tv_normalize_header("  Data   do Evento ") == "data do evento"
    assert _tv_parse_date(datetime(2026, 12, 9, 10, 30)) == "2026-12-09"
    assert _tv_parse_date(date(2026, 12, 9)) == "2026-12-09"
    assert _tv_parse_date("09/12/2026") == "2026-12-09"
    assert _tv_parse_date("2026-12-09") == "2026-12-09"
    assert _tv_parse_date("32/13/2026") is None
    assert _tv_parse_date("") is None
    assert _tv_parse_date(None) is None


def test_tv_xlsx_parser_normalizes_rows_and_deduplicates():
    payload = _xlsx([
        ["Título", "Data", "Local", "Descrição"],
        ["Evento", "09/12/2026", "Auditório", "Descrição curta"],
        ["Evento", "09/12/2026", "Auditório", "Duplicado"],
        ["Sem data", "", "Sala 1", ""],
        [None, None, None, None],
    ])
    result = _tv_parse_events_xlsx(payload)
    assert result["validCount"] == 1
    assert result["ignoredCount"] == 2
    assert result["events"] == [{
        "externalId": result["events"][0]["externalId"],
        "title": "Evento",
        "date": "2026-12-09",
        "origin": "sharepoint_excel",
        "description": "Descrição curta",
        "location": "Auditório",
    }]
    assert len(result["events"][0]["externalId"]) == 16


def test_tv_xlsx_parser_keeps_custom_field_map_and_error_contract():
    payload = _xlsx([["Evento", "Quando"], ["Palestra", "2026-12-10"]])
    result = _tv_parse_events_xlsx(payload, field_map={"title": "Evento", "date": "Quando"})
    assert result["validCount"] == 1
    assert result["events"][0]["title"] == "Palestra"
    assert _tv_parse_events_xlsx(b"invalid")["error"] == "Workbook inválido ou corrompido"
    assert TV_SOURCE_PARSE_ROW_CAP == 5000
