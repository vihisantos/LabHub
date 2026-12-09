"""Builder dos parâmetros RPC da consulta administrativa de dados."""


def build_app_data_describe_rpc_payload(workspace_id):
    """Monta os parâmetros legados da RPC de descrição dos dados do app."""
    return {'p_workspace': workspace_id}
