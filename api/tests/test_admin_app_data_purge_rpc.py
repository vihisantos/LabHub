import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from modules.admin.app_data_purge_rpc import build_app_data_purge_rpc_payload


def test_build_app_data_purge_rpc_payload_preserves_all_parameters():
    workspace_id = 'workspace-123'
    actor_id = 'user-456'
    payload = build_app_data_purge_rpc_payload(workspace_id, actor_id, 'Técnico', 50000, 32 * 1024 * 1024)

    assert payload == {
        'p_workspace': workspace_id,
        'p_actor_id': actor_id,
        'p_actor_name': 'Técnico',
        'p_max_rows': 50000,
        'p_max_bytes': 32 * 1024 * 1024,
    }


def test_build_app_data_purge_rpc_payload_preserves_none_actor_name():
    assert build_app_data_purge_rpc_payload('w', 'u', None, 10, 20)['p_actor_name'] is None
