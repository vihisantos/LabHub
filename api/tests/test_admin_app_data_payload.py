import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from modules.admin.app_data import build_app_data_purge_payload


def test_app_data_purge_payload_preserves_rpc_fields_and_values():
    deleted = {'tv_events': 3, 'tv_playlists': 2}
    data = {
        'result': 'purged',
        'backupId': 'backup-123',
        'backupExpiresAt': '2026-12-09T12:00:00+00:00',
        'deleted': deleted,
        'totalDeleted': '5',
        'auditId': 'audit-456',
    }

    payload = build_app_data_purge_payload('tv', data)

    assert payload == {
        'ok': True,
        'appId': 'tv',
        'backupId': 'backup-123',
        'backupExpiresAt': '2026-12-09T12:00:00+00:00',
        'deleted': deleted,
        'totalDeleted': 5,
        'auditId': 'audit-456',
    }
    assert payload['deleted'] is deleted


def test_app_data_purge_payload_marks_empty_only_for_empty_result():
    payload = build_app_data_purge_payload('tv', {'result': 'empty'})
    assert payload == {
        'ok': True,
        'appId': 'tv',
        'backupId': None,
        'backupExpiresAt': None,
        'deleted': {},
        'totalDeleted': 0,
        'auditId': None,
        'empty': True,
    }


def test_app_data_purge_payload_defaults_missing_rpc_values():
    payload = build_app_data_purge_payload('tv', {})
    assert payload == {
        'ok': True,
        'appId': 'tv',
        'backupId': None,
        'backupExpiresAt': None,
        'deleted': {},
        'totalDeleted': 0,
        'auditId': None,
    }


def test_app_data_purge_payload_preserves_invalid_total_conversion_error():
    try:
        build_app_data_purge_payload('tv', {'totalDeleted': 'invalid'})
    except ValueError:
        pass
    else:
        raise AssertionError('invalid totalDeleted must keep the legacy ValueError')
