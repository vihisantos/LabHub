"""Direct contract tests for the extracted pure ReservaLab policies."""

import json
import sys
from datetime import date, datetime, time as datetime_time
from pathlib import Path

API_DIR = Path(__file__).resolve().parents[2] / 'src' / 'apps' / 'reservalab' / 'api'
if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))

from reservation_identity import reservation_key
from spreadsheet_policies import (
    is_spreadsheet_link_access_error,
    is_spreadsheet_login_response,
    safe_url_for_log,
    spreadsheet_alert_key,
    spreadsheet_status_key,
)
from reservalab_serialization import DateEncoder, excel_time_to_text


def test_safe_url_for_log_discards_sensitive_url_parts():
    url = 'https://user:secret@files.example:8443/private/path.xlsx?share=token#fragment'
    assert safe_url_for_log(url) == 'https://files.example:8443'


def test_safe_url_for_log_handles_invalid_inputs_and_long_hosts():
    assert safe_url_for_log(None) == '<sem url>'
    assert safe_url_for_log('https://example.com:invalid/path') == '<url invalida>'
    result = safe_url_for_log('https://' + ('a' * 140) + '.example/path')
    assert len(result) < 150
    assert '…' in result


def test_spreadsheet_access_error_allowlist_is_unchanged():
    assert is_spreadsheet_link_access_error('HTTP 401 Unauthorized')
    assert is_spreadsheet_link_access_error('HTTP 403 Forbidden')
    assert is_spreadsheet_link_access_error('HTTP 404 Not Found')
    assert not is_spreadsheet_link_access_error('HTTP 400 Bad Request')
    assert not is_spreadsheet_link_access_error('HTTP 500 Internal Server Error')
    assert not is_spreadsheet_link_access_error('timeout')


def test_spreadsheet_login_response_requires_html_signature():
    assert is_spreadsheet_login_response(b'  <!doctype html><html>login')
    assert is_spreadsheet_login_response(b'<html><body>login')
    assert not is_spreadsheet_login_response(b'not an xlsx file')
    assert not is_spreadsheet_login_response('html login')
    assert not is_spreadsheet_login_response(None)


def test_spreadsheet_keys_are_hashed_and_workspace_normalized():
    signed_url = 'https://files.example/reservas.xlsx?share=secret-token'
    key = spreadsheet_status_key(signed_url)
    assert key.startswith('reservalab:spreadsheet-status:')
    assert 'secret-token' not in key
    assert spreadsheet_status_key(signed_url) == key
    assert spreadsheet_alert_key(' Campus-A ') == spreadsheet_alert_key('campus-a')
    assert spreadsheet_alert_key(None) == spreadsheet_alert_key('default')


def test_excel_time_serialization_preserves_seconds_and_date_format():
    assert excel_time_to_text(datetime_time(9, 30)) == '09:30'
    assert excel_time_to_text(datetime_time(14, 15, 30)) == '14:15:30'
    payload = json.dumps(
        {'date': date(2026, 12, 9), 'datetime': datetime(2026, 12, 9, 14, 15),
         'time': datetime_time(9, 30)},
        cls=DateEncoder,
    )
    assert json.loads(payload) == {
        'date': '09/12/2026',
        'datetime': '09/12/2026',
        'time': '09:30',
    }


def test_reservation_identity_preserves_normalization_and_legacy_md5():
    args = (date(2026, 6, 25), ['LAB02', 'LAB01', 'LAB01'], '07h30 às 09h20',
            ' Prof. A ', ' a@x ', ' Maria ', 450, 560)
    key = reservation_key(*args)
    assert key == reservation_key(
        date(2026, 6, 25), ['LAB01', 'LAB02'], 'different fallback text',
        'Prof. A', 'a@x', 'Maria', 450, 560,
    )
    assert len(key) == 32
    assert key != reservation_key(
        date(2026, 6, 26), ['LAB01', 'LAB02'], '07h30 às 09h20',
        'Prof. A', 'a@x', 'Maria', 450, 560,
    )
