#!/usr/bin/env python3
"""Read-only production preflight for migrations 133-136 (ReservaLab).

This checks the live Production catalog and prerequisite rows through SELECT
queries only. It never applies SQL, writes a ledger, or repairs schema objects.
"""
from __future__ import annotations

import os
import sys
from collections.abc import Mapping
from pathlib import Path

_SCRIPTS_DIR = Path(__file__).resolve().parents[1]
if str(_SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(_SCRIPTS_DIR))

from migrate.api import ApiError, ManagementAPI  # noqa: E402
from migrate.environment import (  # noqa: E402
    ENV_ACCESS_TOKEN,
    PRODUCTION,
    TargetEnvironmentError,
    resolve_policy,
    validate_expected_destination,
    validate_project_ref,
)


_RELATIONS_SQL = """
SELECT
  to_regclass('public.lab_reservations')::text AS lab_reservations,
  to_regclass('public.workspaces')::text AS workspaces,
  to_regclass('public.profiles')::text AS profiles,
  to_regclass('public.roles')::text AS roles,
  to_regclass('public.role_permissions')::text AS role_permissions,
  to_regclass('public.memberships')::text AS memberships,
  to_regclass('public.membership_overrides')::text AS membership_overrides
"""

_COLUMNS_SQL = """
SELECT table_name, column_name, udt_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = ANY(ARRAY[
    'workspaces', 'profiles', 'roles', 'role_permissions',
    'memberships', 'membership_overrides'
  ])
"""

_ROLES_SQL = """
SELECT
  count(*) FILTER (WHERE slug = 'tec' AND workspace_id IS NULL) AS global_tec,
  count(*) FILTER (WHERE slug = 'adm' AND workspace_id IS NULL) AS global_adm
FROM public.roles
"""

_ROLE_PERMISSION_UNIQUE_SQL = """
SELECT EXISTS (
  SELECT 1
  FROM pg_index i
  WHERE i.indrelid = 'public.role_permissions'::regclass
    AND i.indisunique
    AND i.indisvalid
    AND i.indpred IS NULL
    AND pg_get_indexdef(i.indexrelid) ~ '\\(role_id, action, scope\\)'
) AS has_role_permission_unique
"""

_FUNCTIONS_SQL = """
SELECT
  to_regprocedure('auth.uid()') IS NOT NULL AS auth_uid,
  to_regprocedure('public.is_super_admin()') IS NOT NULL AS is_super_admin,
  to_regprocedure('public.user_belongs_to_workspace(uuid)') IS NOT NULL
    AS user_belongs_to_workspace,
  to_regprocedure('public.notification_create_with_outbox(jsonb,jsonb)') IS NOT NULL
    AS notification_create_with_outbox,
  CASE
    WHEN to_regprocedure('public.user_can_manage_lab_reservations(uuid,text)') IS NULL
      THEN true
    ELSE (
      SELECT p.prorettype = 'boolean'::regtype
      FROM pg_proc p
      WHERE p.oid = to_regprocedure('public.user_can_manage_lab_reservations(uuid,text)')
    )
  END AS existing_manage_function_compatible,
  CASE
    WHEN to_regprocedure('public.reservalab_workspace_enabled(uuid)') IS NULL
      THEN true
    ELSE (
      SELECT p.prorettype = 'boolean'::regtype
      FROM pg_proc p
      WHERE p.oid = to_regprocedure('public.reservalab_workspace_enabled(uuid)')
    )
  END AS existing_workspace_function_compatible,
  CASE
    WHEN to_regprocedure('public.guard_lab_reservation_conflict()') IS NULL
      THEN true
    ELSE (
      SELECT p.prorettype = 'trigger'::regtype
      FROM pg_proc p
      WHERE p.oid = to_regprocedure('public.guard_lab_reservation_conflict()')
    )
  END AS existing_guard_function_compatible,
  CASE
    WHEN to_regprocedure('public.enqueue_lab_reservation_notification()') IS NULL
      THEN true
    ELSE (
      SELECT p.prorettype = 'trigger'::regtype
      FROM pg_proc p
      WHERE p.oid = to_regprocedure('public.enqueue_lab_reservation_notification()')
    )
  END AS existing_notification_function_compatible
"""

_ROLES_EXIST_SQL = """
SELECT
  count(*) FILTER (WHERE rolname = 'anon') AS anon_role,
  count(*) FILTER (WHERE rolname = 'authenticated') AS authenticated_role,
  count(*) FILTER (WHERE rolname = 'service_role') AS service_role
FROM pg_roles
"""

_REQUIRED_COLUMNS = {
    ("workspaces", "id"): "uuid",
    ("workspaces", "disabled_apps"): "jsonb",
    ("profiles", "id"): "uuid",
    ("roles", "id"): "uuid",
    ("roles", "slug"): "text",
    ("roles", "workspace_id"): "uuid",
    ("role_permissions", "role_id"): "uuid",
    ("role_permissions", "action"): "text",
    ("role_permissions", "scope"): "text",
    ("memberships", "id"): "uuid",
    ("memberships", "profile_id"): "uuid",
    ("memberships", "workspace_id"): "uuid",
    ("memberships", "role_id"): "uuid",
    ("memberships", "status"): "text",
    ("membership_overrides", "membership_id"): "uuid",
    ("membership_overrides", "action"): "text",
    ("membership_overrides", "effect"): "text",
}


def _one(api: ManagementAPI, sql: str) -> Mapping:
    rows = api.query(sql)
    if not isinstance(rows, list) or len(rows) != 1 or not isinstance(rows[0], Mapping):
        raise RuntimeError("Production catalog query returned an unexpected shape")
    return rows[0]


def validate_snapshot(snapshot: Mapping) -> list[str]:
    """Return blockers for the exact dependencies used by migrations 133-136."""
    blockers: list[str] = []
    relations = snapshot["relations"]
    if relations.get("lab_reservations") is not None:
        blockers.append(
            "public.lab_reservations already exists although migration 133 is pending; "
            "CREATE TABLE IF NOT EXISTS would conceal its actual shape"
        )
    for relation in (
        "workspaces", "profiles", "roles", "role_permissions",
        "memberships", "membership_overrides",
    ):
        if relations.get(relation) is None:
            blockers.append(f"required relation public.{relation} is missing")

    columns = {
        (str(row["table_name"]), str(row["column_name"])): str(row["udt_name"])
        for row in snapshot["columns"]
    }
    for key, expected_type in _REQUIRED_COLUMNS.items():
        actual = columns.get(key)
        if actual != expected_type:
            blockers.append(
                f"public.{key[0]}.{key[1]} expected {expected_type}, found {actual or 'missing'}"
            )

    roles = snapshot["roles"]
    if int(roles.get("global_tec") or 0) != 1:
        blockers.append("expected exactly one global role slug='tec'")
    if int(roles.get("global_adm") or 0) != 1:
        blockers.append("expected exactly one global role slug='adm'")

    if not snapshot["role_permission_unique"].get("has_role_permission_unique"):
        blockers.append(
            "public.role_permissions lacks a valid unique index on (role_id, action, scope)"
        )

    for key in ("auth_uid", "is_super_admin", "user_belongs_to_workspace",
                "notification_create_with_outbox"):
        if not snapshot["functions"].get(key):
            blockers.append(f"required function {key} is missing")

    for key in ("existing_manage_function_compatible",
                "existing_workspace_function_compatible",
                "existing_guard_function_compatible",
                "existing_notification_function_compatible"):
        if not snapshot["functions"].get(key):
            blockers.append(f"existing ReservaLab function has incompatible return type: {key}")

    for key in ("anon_role", "authenticated_role", "service_role"):
        if int(snapshot["database_roles"].get(key) or 0) != 1:
            blockers.append(f"PostgreSQL role {key} is missing")

    return blockers


def read_snapshot(api: ManagementAPI) -> dict:
    """Collect only catalog and prerequisite-row SELECTs from the target."""
    return {
        "relations": _one(api, _RELATIONS_SQL),
        "columns": api.query(_COLUMNS_SQL) or [],
        "roles": _one(api, _ROLES_SQL),
        "role_permission_unique": _one(api, _ROLE_PERMISSION_UNIQUE_SQL),
        "functions": _one(api, _FUNCTIONS_SQL),
        "database_roles": _one(api, _ROLES_EXIST_SQL),
    }


def main() -> int:
    try:
        policy = resolve_policy(target=PRODUCTION)
        project_ref = os.environ.get(policy.project_ref_env_var, "")
        token = os.environ.get(ENV_ACCESS_TOKEN, "")
        validate_project_ref(project_ref, policy)
        validate_expected_destination(project_ref, policy)
        if not token:
            raise TargetEnvironmentError(f"{ENV_ACCESS_TOKEN} ausente")
        api = ManagementAPI(
            access_token=token,
            project_ref=project_ref,
            access_token_env_var=ENV_ACCESS_TOKEN,
            project_ref_env_var=policy.project_ref_env_var,
        )
        api._headers()
        blockers = validate_snapshot(read_snapshot(api))
    except (ApiError, TargetEnvironmentError, RuntimeError, OSError) as exc:
        print(f"[production-schema-preflight] BLOCK: {exc}", file=sys.stderr)
        return 1

    if blockers:
        print("[production-schema-preflight] BLOCK: precondições incompatíveis", file=sys.stderr)
        for blocker in blockers:
            print(f"[production-schema-preflight] - {blocker}", file=sys.stderr)
        return 1

    print(
        "[production-schema-preflight] PASS: dependências, tipos, funções, "
        "roles e índice RBAC compatíveis; lab_reservations ainda não existe."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
