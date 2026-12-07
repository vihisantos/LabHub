import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from modules.admin.app_data_describe_rpc import build_app_data_describe_rpc_payload


def test_build_app_data_describe_rpc_payload_uses_workspace_parameter():
    workspace_id = 'workspace-123'
    assert build_app_data_describe_rpc_payload(workspace_id) == {
        'p_workspace': workspace_id,
    }


def test_build_app_data_describe_rpc_payload_preserves_none():
    assert build_app_data_describe_rpc_payload(None) == {'p_workspace': None}
