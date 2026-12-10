"""Global Admin audit-log route registration."""

def register_admin_audit_routes(
    *,
    route_once,
    require_auth,
    require_action_rbac,
    jsonify,
    logger,
    require_super_admin,
    require_supabase,
    get_requests,
    supabase_url,
    supabase_headers,
):
    """Register the read-only global audit-log endpoint with legacy contracts."""

    @route_once("/api/admin/audit-logs", methods=["GET"])
    @require_auth
    @require_action_rbac("admin.audit.view", scope="global")
    def admin_audit_logs_list():
        """List the latest 100 workspace audit logs. Super-admin only."""
        admin_err = require_super_admin()
        if admin_err:
            return admin_err
        if not require_supabase():
            return jsonify({"error": "Supabase não configurado"}), 503
        try:
            resp = get_requests().get(
                f"{supabase_url}/rest/v1/workspace_audit_logs"
                f"?select=*&order=created_at.desc&limit=100",
                headers=supabase_headers(),
                timeout=15,
            )
            if not resp.ok:
                return jsonify({"error": "Erro ao buscar logs"}), 502
            return jsonify({"logs": resp.json() or []})
        except Exception as exc:
            logger.error("Erro interno na API: %s", exc)
            return jsonify({"error": "Erro interno"}), 500

    return {"admin_audit_logs_list": admin_audit_logs_list}
