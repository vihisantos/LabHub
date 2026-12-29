"""Rotas de gestão de memberships do Admin (RBAC 2.0).

O módulo registra o conjunto completo de operações por unidade:
upsert, remoção e definição do responsável. As dependências de infraestrutura
são recebidas do app composto para preservar o singleton Flask e evitar
imports circulares com a aplicação legada.
"""


def register_admin_membership_routes(
    *,
    route_once,
    require_auth,
    require_admin,
    request,
    jsonify,
    logger,
    require_supabase,
    is_valid_admin_uuid,
    validate_membership_workspace_id,
    membership_role_slug,
    rpc,
    build_membership_rpc_payload,
    membership_rpc_failure,
    membership_rpc_error_message,
    uuid_re,
):
    """Register the Admin membership endpoints with their existing contracts."""

    def admin_membership_rpc_error(resp, log_tag):
        """Extrai a mensagem da RPC sem expor detalhes SQL ao cliente."""
        msg = membership_rpc_error_message(resp)
        logger.error(
            "[admin] %s rpc %s: %s",
            log_tag,
            resp.status_code,
            (resp.text or "")[:300],
        )
        return msg

    @route_once("/api/admin/users/<user_id>/membership", methods=["POST"])
    @require_auth
    @require_admin
    def admin_upsert_membership(user_id):
        """Cria ou atualiza a membership de UMA unidade (migration 072).

        Body: {"workspace_id": uuid, "role": "role-technician"}.
        Sempre ativa (reativa suspensas/removidas); managed_by preservado.
        Exige conta active — pending não recebe acesso (403).
        """
        if not require_supabase():
            return jsonify({"error": "Supabase não configurado"}), 503
        if not is_valid_admin_uuid(user_id):
            return jsonify({"error": "ID de usuário inválido"}), 400
        try:
            body = request.get_json(silent=True) or {}
            workspace_id = body.get("workspace_id")
            if not validate_membership_workspace_id(workspace_id):
                return jsonify({"error": "workspace_id inválido"}), 400
            slug = membership_role_slug(body.get("role"))
            if not slug:
                return jsonify({
                    "error": "Cargo desconhecido ou sem representação no servidor"
                }), 400

            resp = rpc("admin_upsert_membership", build_membership_rpc_payload(
                "upsert", user_id, workspace_id, role_slug=slug
            ))
            if resp.status_code != 200:
                msg = admin_membership_rpc_error(resp, "upsert_membership")
                error_message, error_status = membership_rpc_failure("upsert", msg)
                return jsonify({"error": error_message}), error_status
            return jsonify({"ok": True, "membership": resp.json() or {}})
        except Exception as e:
            logger.error("Erro interno na API: %s", e)
            return jsonify({"error": "Erro interno"}), 500

    @route_once("/api/admin/users/<user_id>/membership", methods=["DELETE"])
    @require_auth
    @require_admin
    def admin_remove_membership(user_id):
        """Remove a membership de UMA unidade (migration 072).

        Body: {"workspace_id": uuid}. Idempotente (inexistente → removed=false).
        Dependentes de managed_by caem para NULL (FK 045). Não exige conta
        active (limpeza só reduz acesso).
        """
        if not require_supabase():
            return jsonify({"error": "Supabase não configurado"}), 503
        if not is_valid_admin_uuid(user_id):
            return jsonify({"error": "ID de usuário inválido"}), 400
        try:
            body = request.get_json(silent=True) or {}
            workspace_id = body.get("workspace_id")
            if not validate_membership_workspace_id(workspace_id):
                return jsonify({"error": "workspace_id inválido"}), 400

            resp = rpc("admin_remove_membership", build_membership_rpc_payload(
                "remove", user_id, workspace_id
            ))
            if resp.status_code != 200:
                msg = admin_membership_rpc_error(resp, "remove_membership")
                error_message, error_status = membership_rpc_failure("remove", msg)
                return jsonify({"error": error_message}), error_status
            return jsonify({"ok": True, "removed": bool(resp.json())})
        except Exception as e:
            logger.error("Erro interno na API: %s", e)
            return jsonify({"error": "Erro interno"}), 500

    @route_once("/api/admin/users/<user_id>/manager", methods=["POST"])
    @require_auth
    @require_admin
    def admin_set_manager(user_id):
        """Define/limpa o responsável (managed_by) da membership da unidade.

        Body: {"workspace_id": uuid, "manager_membership_id": uuid|null}.
        A guarda estrutural permanece no trigger 045 (mesma unidade, gestor
        ativo, sem ciclo). Exige conta active.
        """
        if not require_supabase():
            return jsonify({"error": "Supabase não configurado"}), 503
        if not is_valid_admin_uuid(user_id):
            return jsonify({"error": "ID de usuário inválido"}), 400
        try:
            body = request.get_json(silent=True) or {}
            workspace_id = body.get("workspace_id")
            if not validate_membership_workspace_id(workspace_id):
                return jsonify({"error": "workspace_id inválido"}), 400
            manager_id = body.get("manager_membership_id")
            if manager_id is not None and (
                not isinstance(manager_id, str) or not uuid_re.match(manager_id)
            ):
                return jsonify({"error": "manager_membership_id inválido"}), 400

            resp = rpc("admin_set_manager", build_membership_rpc_payload(
                "set_manager", user_id, workspace_id, manager_id=manager_id
            ))
            if resp.status_code != 200:
                msg = admin_membership_rpc_error(resp, "set_manager")
                error_message, error_status = membership_rpc_failure("set_manager", msg)
                return jsonify({"error": error_message}), error_status
            return jsonify({"ok": True, "membership": resp.json() or {}})
        except Exception as e:
            logger.error("Erro interno na API: %s", e)
            return jsonify({"error": "Erro interno"}), 500

    return {
        "admin_upsert_membership": admin_upsert_membership,
        "admin_remove_membership": admin_remove_membership,
        "admin_set_manager": admin_set_manager,
    }
