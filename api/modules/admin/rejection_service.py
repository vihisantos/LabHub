"""Shared service helpers for the Admin account-rejection flow.

The service receives its HTTP client, Supabase URL, headers factory and logger
explicitly. It does not import the legacy ReservaLab API or own application
configuration, so both the central Admin route and the legacy compatibility
route can use the same implementation without a circular dependency.
"""

REJECTABLE_STATUS = "pending"
REJECTED_STATUS = "rejected"

# 100 years: reversible through the Supabase Auth Admin API.
REJECT_BAN_DURATION = "876000h"


def auth_admin_ban(
    user_id,
    duration,
    *,
    requests_client,
    supabase_url,
    supabase_headers,
):
    """Disable an Auth identity without deleting auth.users."""
    return requests_client.put(
        f"{supabase_url}/auth/v1/admin/users/{user_id}",
        headers=supabase_headers(),
        json={"ban_duration": duration},
        timeout=30,
    )


def profiles_patch(
    user_id,
    payload,
    expected_status=None,
    *,
    requests_client,
    supabase_url,
    supabase_headers,
):
    """Patch profiles, optionally enforcing status in the same DB update.

    When expected_status is supplied, PostgREST applies it in the UPDATE filter
    itself. An empty representation means the precondition did not match.
    """
    params = {"id": f"eq.{user_id}"}
    if expected_status is not None:
        params["status"] = f"eq.{expected_status}"
    return requests_client.patch(
        f"{supabase_url}/rest/v1/profiles",
        params=params,
        headers={**supabase_headers(), "Prefer": "return=representation"},
        json=payload,
        timeout=30,
    )


def log_rejection_audit(
    actor,
    target,
    prev_status,
    *,
    requests_client,
    supabase_url,
    supabase_headers,
    logger,
):
    """Write explicit actor attribution for an account rejection.

    Audit failure never rolls back the already-applied account state.
    """
    actor = actor or {}
    actor_id = actor.get("id")
    workspace_id = None
    try:
        resp = requests_client.get(
            f"{supabase_url}/rest/v1/memberships",
            params={
                "profile_id": f'eq.{target["id"]}',
                "status": "eq.active",
                "select": "workspace_id",
                "limit": "1",
            },
            headers=supabase_headers(),
            timeout=15,
        )
        if resp.ok and resp.json():
            workspace_id = resp.json()[0].get("workspace_id")
    except Exception as exc:  # noqa: BLE001 - audit must not break rejection
        logger.warning(
            "[reject] workspace_id para auditoria indisponivel: %s", exc
        )

    payload = {
        "workspace_id": workspace_id,
        "actor_id": actor_id,
        "actor_name": actor.get("name") or actor.get("email") or "",
        "action": "account_rejected",
        "entity": "user",
        "entity_id": str(target.get("id") or ""),
        "entity_label": target.get("name") or target.get("email") or "",
        "meta": {
            "prev_status": prev_status,
            "new_status": REJECTED_STATUS,
            "auth_disabled": True,
        },
    }
    try:
        resp = requests_client.post(
            f"{supabase_url}/rest/v1/app_audit_logs",
            headers=supabase_headers(),
            json=payload,
            timeout=30,
        )
        if not resp.ok:
            logger.error(
                "[reject] falha ao gravar auditoria: %s %s",
                resp.status_code,
                resp.text[:300],
            )
            return False
        return True
    except Exception as exc:  # noqa: BLE001 - audit must not break rejection
        logger.error("[reject] excecao ao gravar auditoria: %s", exc)
        return False
