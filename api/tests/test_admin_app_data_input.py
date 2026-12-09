import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from modules.admin.app_data_input import validate_app_data_purge_input


SUPPORTED = {'tv'}


def test_app_data_purge_input_accepts_app_id_aliases_and_trims():
    assert validate_app_data_purge_input({'appId': ' tv '}, 'ws-1', SUPPORTED) == (
        'tv', None, None
    )
    assert validate_app_data_purge_input({'app_id': 'tv'}, 'ws-1', SUPPORTED) == (
        'tv', None, None
    )


def test_app_data_purge_input_requires_app_id():
    assert validate_app_data_purge_input({}, 'ws-1', SUPPORTED) == (
        None, 'required', 'appId é obrigatório'
    )
    assert validate_app_data_purge_input({'appId': '   '}, 'ws-1', SUPPORTED)[1] == 'required'


def test_app_data_purge_input_rejects_unsupported_app_before_workspace_check():
    assert validate_app_data_purge_input(
        {'appId': 'stock', 'workspaceId': 'other'}, 'ws-1', SUPPORTED
    ) == (
        None, 'unsupported', 'App "stock" não suporta limpeza de dados'
    )


def test_app_data_purge_input_rejects_body_workspace_mismatch():
    assert validate_app_data_purge_input(
        {'appId': 'tv', 'workspaceId': 'other'}, 'ws-1', SUPPORTED
    ) == (
        None, 'workspace', 'Access denied to this workspace'
    )


def test_app_data_purge_input_ignores_matching_or_empty_workspace():
    assert validate_app_data_purge_input(
        {'appId': 'tv', 'workspaceId': 'ws-1'}, 'ws-1', SUPPORTED
    ) == ('tv', None, None)
    assert validate_app_data_purge_input({'appId': 'tv', 'workspaceId': ''}, 'ws-1', SUPPORTED) == (
        'tv', None, None
    )
