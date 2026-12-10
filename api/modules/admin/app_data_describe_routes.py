"""Workspace-scoped, read-only Admin app-data description route registration."""


def register_admin_app_data_describe_routes(
    *,
    route_once,
    require_auth,
    require_workspace,
    require_module_auth,
    require_action_rbac,
    jsonify,
    logger,
    require_workspace_app_manager,
    supabase_configured,
    supabase_unavailable,
    validate_app_id,
    rpc,
    build_rpc_payload,
    build_response_payload,
    get_workspace_id,
):
    """Register the existing TV data-count endpoint without changing its gates."""

    @route_once("/api/admin/app-data/describe", methods=["POST"])
    @require_auth
    @require_workspace
    @require_module_auth("tv")
    @require_action_rbac("admin.app.purge", scope="workspace")
    def admin_app_data_describe():
        """Return real content-data counts for the authenticated workspace.

        Body: {"appId": "tv"} (required; other apps return 400).
        Response: {ok, appId, workspaceId, tables, total}.
        """
        manager_err = require_workspace_app_manager()
        if manager_err:
            return manager_err

        if not supabase_configured():
            return supabase_unavailable()

        app_id, err = validate_app_id()
        if err:
            return err

        try:
            resp = rpc("describe_tv_app_data", build_rpc_payload(get_workspace_id()))
            if resp.status_code != 200:
                logger.error(
                    "[app-data] describe rpc %s: %s",
                    resp.status_code,
                    resp.text[:300],
                )
                return jsonify({"error": "Não foi possível calcular as contagens"}), 502
            data = resp.json() or {}
            return jsonify(build_response_payload(app_id, get_workspace_id(), data))
        except Exception as exc:
            logger.error("[app-data] describe error: %s", exc)
            return jsonify({"error": "Erro interno"}), 500

    return {"admin_app_data_describe": admin_app_data_describe}
