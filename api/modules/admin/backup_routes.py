"""Mutating global Admin routes for backup lifecycle and workspace deletion."""


def register_admin_backup_routes(
    *,
    route_once,
    require_auth,
    require_action_rbac,
    require_super_admin,
    require_supabase,
    jsonify,
    get_requests,
    supabase_url,
    supabase_headers,
    quote,
    datetime,
    timedelta,
    timezone,
    logger,
    g,
    is_valid_backup_id,
    is_valid_admin_uuid,
    is_valid_workspace_backup_data,
    is_backup_expired,
    actor_display_name,
    build_workspace_backup_payload,
    build_workspace_audit_payload,
    backup_ttl_days,
):
    """Register backup and workspace-delete endpoints with existing guards."""

    @route_once("/api/admin/backups/prune", methods=["POST"])
    @require_auth
    @require_action_rbac("admin.backup.delete", scope="global")
    def admin_backups_prune():
        """Delete expired backups. Super_admin only."""
        admin_err = require_super_admin()
        if admin_err:
            return admin_err
        if not require_supabase():
            return jsonify({"error": "Supabase não configurado"}), 503
        try:
            resp = get_requests().delete(
                f"{supabase_url}/rest/v1/workspace_backups"
                f"?expires_at=lt.{datetime.now(timezone.utc).isoformat()}",
                headers=supabase_headers(),
                timeout=15,
            )
            if not resp.ok:
                return jsonify({"error": "Erro ao limpar backups"}), 502
            return jsonify({"ok": True})
        except Exception as exc:
            logger.error("Erro interno na API: %s", exc)
            return jsonify({"error": "Erro interno"}), 500

    @route_once("/api/admin/backups/<backup_id>/restore", methods=["POST"])
    @require_auth
    @require_action_rbac("admin.backup.restore", scope="global")
    def admin_backups_restore(backup_id):
        """Restore a workspace from backup. Super_admin only.

        Flow: validate → read backup → check TTL → upsert workspace →
        audit log → delete consumed backup.
        """
        admin_err = require_super_admin()
        if admin_err:
            return admin_err
        if not require_supabase():
            return jsonify({"error": "Supabase não configurado"}), 503
        if not is_valid_backup_id(backup_id):
            return jsonify({"error": "ID de backup inválido"}), 400
        try:
            # 1. Read backup
            resp = get_requests().get(
                f"{supabase_url}/rest/v1/workspace_backups"
                f"?id=eq.{quote(backup_id)}&select=*",
                headers=supabase_headers(),
                timeout=15,
            )
            if not resp.ok:
                return jsonify({"error": "Erro ao buscar backup"}), 502
            rows = resp.json() or []
            if not rows:
                return jsonify({"error": "Backup não encontrado"}), 404

            backup = rows[0]
            expires_at = backup.get("expires_at", "")
            if is_backup_expired(expires_at, datetime.now(timezone.utc)):
                return jsonify({"error": "Backup expirado"}), 410

            workspace_data = backup.get("workspace_data")
            if not is_valid_workspace_backup_data(workspace_data):
                return jsonify({"error": "Dados do backup inválidos"}), 422

            # 2. Restore workspace via upsert
            upsert_resp = get_requests().post(
                f"{supabase_url}/rest/v1/workspaces",
                headers={
                    **supabase_headers(),
                    "Prefer": "resolution=merge-duplicates,return=minimal",
                },
                json=workspace_data,
                timeout=15,
            )
            if not upsert_resp.ok:
                return jsonify({"error": "Falha ao restaurar workspace"}), 502

            # 3. Audit log
            user = g.user or {}
            actor_name = actor_display_name(user)
            get_requests().post(
                f"{supabase_url}/rest/v1/workspace_audit_logs",
                headers={**supabase_headers(), "Prefer": "return=minimal"},
                json=build_workspace_audit_payload(
                    action="restore",
                    workspace_id=workspace_data.get("id"),
                    workspace_name=workspace_data.get("name"),
                    actor_id=g.user_id,
                    actor_name=actor_name,
                ),
                timeout=15,
            )

            # 4. Delete consumed backup
            get_requests().delete(
                f"{supabase_url}/rest/v1/workspace_backups?id=eq.{quote(backup_id)}",
                headers={**supabase_headers(), "Prefer": "return=minimal"},
                timeout=15,
            )

            return jsonify({"ok": True, "workspace_id": workspace_data.get("id")})
        except Exception as exc:
            logger.error("Erro interno na API: %s", exc)
            return jsonify({"error": "Erro interno"}), 500

    @route_once("/api/admin/backups/<backup_id>", methods=["DELETE"])
    @require_auth
    @require_action_rbac("admin.backup.delete", scope="global")
    def admin_backups_delete(backup_id):
        """Delete a specific backup. Super_admin only."""
        admin_err = require_super_admin()
        if admin_err:
            return admin_err
        if not require_supabase():
            return jsonify({"error": "Supabase não configurado"}), 503
        if not is_valid_backup_id(backup_id):
            return jsonify({"error": "ID de backup inválido"}), 400
        try:
            resp = get_requests().delete(
                f"{supabase_url}/rest/v1/workspace_backups?id=eq.{quote(backup_id)}",
                headers={**supabase_headers(), "Prefer": "return=minimal"},
                timeout=15,
            )
            if not resp.ok:
                return jsonify({"error": "Erro ao excluir backup"}), 502
            return jsonify({"ok": True})
        except Exception as exc:
            logger.error("Erro interno na API: %s", exc)
            return jsonify({"error": "Erro interno"}), 500

    @route_once("/api/admin/workspaces/<workspace_id>/delete", methods=["POST"])
    @require_auth
    @require_action_rbac("admin.workspace.delete", scope="global")
    def admin_workspace_delete_with_backup(workspace_id):
        """Delete a workspace with backup + audit. Super_admin only.

        Preserve the legacy sequence: validate → backup → delete workspace →
        audit → prune expired backups (best-effort).
        """
        admin_err = require_super_admin()
        if admin_err:
            return admin_err
        if not require_supabase():
            return jsonify({"error": "Supabase não configurado"}), 503
        if not is_valid_admin_uuid(workspace_id):
            return jsonify({"error": "ID de workspace inválido"}), 400

        try:
            # 1. Fetch workspace data for backup
            ws_resp = get_requests().get(
                f"{supabase_url}/rest/v1/workspaces?id=eq.{quote(workspace_id)}&select=*",
                headers=supabase_headers(),
                timeout=15,
            )
            if not ws_resp.ok:
                return jsonify({"error": "Erro ao buscar workspace"}), 502
            ws_rows = ws_resp.json() or []
            if not ws_rows:
                return jsonify({"error": "Workspace não encontrado"}), 404

            ws_data = ws_rows[0]
            ws_name = ws_data.get("name", "")

            # 2. Create backup
            expires_at = (
                datetime.now(timezone.utc) + timedelta(days=backup_ttl_days)
            ).isoformat()
            user = g.user or {}
            actor_name = actor_display_name(user)
            backup_resp = get_requests().post(
                f"{supabase_url}/rest/v1/workspace_backups",
                headers={**supabase_headers(), "Prefer": "return=minimal"},
                json=build_workspace_backup_payload(
                    workspace_id=workspace_id,
                    workspace_name=ws_name,
                    workspace_data=ws_data,
                    deleted_by=g.user_id,
                    deleted_by_name=actor_name,
                    expires_at=expires_at,
                ),
                timeout=15,
            )
            if not backup_resp.ok:
                return jsonify({"error": "Falha ao criar backup"}), 502

            # 3. Delete workspace
            del_resp = get_requests().delete(
                f"{supabase_url}/rest/v1/workspaces?id=eq.{quote(workspace_id)}",
                headers={**supabase_headers(), "Prefer": "return=minimal"},
                timeout=15,
            )
            if not del_resp.ok:
                return jsonify({"error": "Falha ao excluir workspace"}), 502

            # 4. Audit log
            get_requests().post(
                f"{supabase_url}/rest/v1/workspace_audit_logs",
                headers={**supabase_headers(), "Prefer": "return=minimal"},
                json=build_workspace_audit_payload(
                    action="delete",
                    workspace_id=workspace_id,
                    workspace_name=ws_name,
                    actor_id=g.user_id,
                    actor_name=actor_name,
                ),
                timeout=15,
            )

            # 5. Prune expired (best-effort)
            get_requests().delete(
                f"{supabase_url}/rest/v1/workspace_backups"
                f"?expires_at=lt.{datetime.now(timezone.utc).isoformat()}",
                headers={**supabase_headers(), "Prefer": "return=minimal"},
                timeout=15,
            )

            return jsonify({"ok": True, "backup_name": ws_name})
        except Exception as exc:
            logger.error("Erro interno na API: %s", exc)
            return jsonify({"error": "Erro interno"}), 500

    return {
        "admin_backups_prune": admin_backups_prune,
        "admin_backups_restore": admin_backups_restore,
        "admin_backups_delete": admin_backups_delete,
        "admin_workspace_delete_with_backup": admin_workspace_delete_with_backup,
    }
