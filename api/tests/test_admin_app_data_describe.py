import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from modules.admin.app_data_describe import build_app_data_describe_payload


def test_build_app_data_describe_payload_preserves_complete_rpc_result():
    tables = {'tv_events': 3, 'tv_media': 8}
    data = {'tables': tables, 'total': 11}

    result = build_app_data_describe_payload('tv', 'workspace-123', data)

    assert result == {
        'ok': True,
        'appId': 'tv',
        'workspaceId': 'workspace-123',
        'tables': tables,
        'total': 11,
    }
    assert result['tables'] is tables


def test_build_app_data_describe_payload_uses_legacy_defaults():
    result = build_app_data_describe_payload('tv', 'workspace-123', {})

    assert result == {
        'ok': True,
        'appId': 'tv',
        'workspaceId': 'workspace-123',
        'tables': {},
        'total': 0,
    }


def test_build_app_data_describe_payload_preserves_explicit_none_total():
    result = build_app_data_describe_payload(
        'tv', 'workspace-123', {'tables': None, 'total': None}
    )

    assert result == {
        'ok': True,
        'appId': 'tv',
        'workspaceId': 'workspace-123',
        'tables': {},
        'total': None,
    }
