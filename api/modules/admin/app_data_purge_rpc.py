"""Builder do payload RPC para limpeza administrativa de dados."""


def build_app_data_purge_rpc_payload(workspace_id, actor_id, actor_name, max_rows, max_bytes):
    """Monta os parâmetros legados da RPC de limpeza, sem efeitos colaterais."""
    return {
        'p_workspace': workspace_id,
        'p_actor_id': actor_id,
        'p_actor_name': actor_name,
        'p_max_rows': max_rows,
        'p_max_bytes': max_bytes,
    }
