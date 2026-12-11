"""Workspace-scoped Admin TV data purge route registration."""


def register_admin_app_data_purge_routes(
    *,
    route_once,
    require_auth,
    require_workspace,
    require_module_auth,
    require_action_rbac,
    jsonify,
    logger,
    request,
    g,
    require_workspace_app_manager,
    supabase_configured,
    supabase_unavailable,
    validate_app_id,
    actor_name,
    rpc,
    build_rpc_payload,
    build_response_payload,
    error_response,
    max_rows,
    max_bytes,
):
    """Register the atomic TV data purge endpoint without changing its gates."""

    @route_once("/api/admin/app-data/purge", methods=["POST"])
    @require_auth
    @require_workspace
    @require_module_auth("tv")
    @require_action_rbac("admin.app.purge", scope="workspace")
    def admin_app_data_purge():
        """Purge TV content data for the authenticated workspace.

        SQL guarantees a single transaction: counts, size guard, backup,
        deletes and audit. A failed/oversized backup removes nothing.
        The workspace is always taken from the authenticated request context.
        """
        manager_err = require_workspace_app_manager()
        if manager_err:
            return manager_err

        if not supabase_configured():
            return supabase_unavailable()

        app_id, err = validate_app_id()
        if err:
            return err

        actor_display_name = actor_name(g.user or {})

        try:
            resp = rpc(
                "purge_tv_app_data",
                build_rpc_payload(
                    g.workspace_id,
                    g.user_id,
                    actor_display_name,
                    max_rows,
                    max_bytes,
                ),
            )

            if resp.status_code == 200:
                data = resp.json() or {}
                payload = build_response_payload(app_id, data)
                logger.info(
                    "[app-data] purge ws=%s app=%s total=%s backup=%s audit=%s actor=%s",
                    g.workspace_id,
                    app_id,
                    payload["totalDeleted"],
                    payload.get("backupId"),
                    payload.get("auditId"),
                    g.user_id,
                )
                return jsonify(payload)

            response_text = resp.text or ""
            logger.error(
                "[app-data] purge rpc %s: %s",
                resp.status_code,
                response_text[:300],
            )
            error_payload, error_status = error_response(response_text)
            return jsonify(error_payload), error_status
        except Exception as exc:
            logger.error("[app-data] purge error: %s", exc)
            return jsonify({"error": "Erro interno"}), 500

    return {"admin_app_data_purge": admin_app_data_purge}
