"""Read-only global Admin backup listing route registration."""


def register_admin_backup_list_routes(
    *,
    route_once,
    require_auth,
    jsonify,
    logger,
    require_super_admin,
    require_supabase,
    get_requests,
    supabase_url,
    supabase_headers,
    datetime,
    timezone,
):
    """Register the legacy backup-list endpoint without extracting mutations."""

    @route_once("/api/admin/backups", methods=["GET"])
    @require_auth
    def admin_backups_list():
        """List non-expired workspace backups. Super_admin only."""
        admin_err = require_super_admin()
        if admin_err:
            return admin_err
        if not require_supabase():
            return jsonify({"error": "Supabase não configurado"}), 503
        try:
            resp = get_requests().get(
                f"{supabase_url}/rest/v1/workspace_backups"
                f"?expires_at=gt.{datetime.now(timezone.utc).isoformat()}"
                f"&select=*&order=created_at.desc",
                headers=supabase_headers(),
                timeout=15,
            )
            if not resp.ok:
                return jsonify({"error": "Erro ao buscar backups"}), 502
            return jsonify({"backups": resp.json() or []})
        except Exception as exc:
            logger.error("Erro interno na API: %s", exc)
            return jsonify({"error": "Erro interno"}), 500

    return {"admin_backups_list": admin_backups_list}
