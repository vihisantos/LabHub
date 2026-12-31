#!/usr/bin/env python3
"""Read-only production preflight for migrations 133-137 (ReservaLab).

This checks the live Production catalog, prerequisite rows and migration ledger
through SELECT queries only. An existing reservation table is accepted only
when migration 133 is recorded with its exact filename and the live table still
satisfies the foundational 133 schema contract. It never writes or repairs.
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

_RESERVATION_COLUMNS_SQL = """
SELECT column_name, udt_name, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'lab_reservations'
"""

_RESERVATION_RELATION_SQL = """
SELECT c.relrowsecurity, c.relforcerowsecurity
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname = 'lab_reservations'
"""

_RESERVATION_CONSTRAINTS_SQL = """
SELECT conname
FROM pg_constraint
WHERE conrelid = to_regclass('public.lab_reservations')
"""

_RESERVATION_POLICIES_SQL = """
SELECT policyname, cmd
FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'lab_reservations'
"""

_RESERVATION_TRIGGERS_SQL = """
SELECT tgname FROM pg_trigger
WHERE tgrelid = to_regclass('public.lab_reservations') AND NOT tgisinternal
"""

_WORKSPACE_TRIGGERS_SQL = """
SELECT tgname FROM pg_trigger
WHERE tgrelid = 'public.workspaces'::regclass AND NOT tgisinternal
"""

_MIGRATION_HISTORY_SQL = """
SELECT version, filename
FROM public.schema_migrations
WHERE version IN ('133', '134', '135', '136', '137')
ORDER BY version
"""

_EXPECTED_RESERVALAB_MIGRATIONS = {
    "133": "133_lab_reservations.sql",
    "134": "134_lab_reservations_past_time_guard.sql",
    "135": "135_restore_reservalab_workspace_enabled.sql",
    "136": "136_restore_reservalab_conflict_guard.sql",
    "137": "137_workspace_lab_count.sql",
}

_REQUIRED_RESERVATION_COLUMNS = {
    "id": ("uuid", "NO"),
    "workspace_id": ("uuid", "NO"),
    "created_by": ("uuid", "NO"),
    "professor": ("text", "NO"),
    "assunto": ("text", "NO"),
    "finalidade": ("text", "NO"),
    "observacoes": ("text", "NO"),
    "alunos": ("int4", "YES"),
    "data": ("date", "NO"),
    "horario_inicio": ("time", "NO"),
    "horario_fim": ("time", "NO"),
    "labs": ("_text", "NO"),
    "status": ("text", "NO"),
    "created_at": ("timestamptz", "NO"),
    "updated_at": ("timestamptz", "NO"),
}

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
  to_regprocedure('public.user_can_manage_lab_reservations(uuid,text)') IS NOT NULL
    AS existing_manage_function_present,
  CASE
    WHEN to_regprocedure('public.user_can_manage_lab_reservations(uuid,text)') IS NULL
      THEN true
    ELSE (
      SELECT p.prorettype = 'boolean'::regtype
      FROM pg_proc p
      WHERE p.oid = to_regprocedure('public.user_can_manage_lab_reservations(uuid,text)')
    )
  END AS existing_manage_function_compatible,
  to_regprocedure('public.reservalab_workspace_enabled(uuid)') IS NOT NULL
    AS existing_workspace_function_present,
  CASE
    WHEN to_regprocedure('public.reservalab_workspace_enabled(uuid)') IS NULL
      THEN true
    ELSE (
      SELECT p.prorettype = 'boolean'::regtype
      FROM pg_proc p
      WHERE p.oid = to_regprocedure('public.reservalab_workspace_enabled(uuid)')
    )
  END AS existing_workspace_function_compatible,
  to_regprocedure('public.guard_lab_reservation_conflict()') IS NOT NULL
    AS existing_guard_function_present,
  CASE
    WHEN to_regprocedure('public.guard_lab_reservation_conflict()') IS NULL
      THEN true
    ELSE (
      SELECT p.prorettype = 'trigger'::regtype
      FROM pg_proc p
      WHERE p.oid = to_regprocedure('public.guard_lab_reservation_conflict()')
    )
  END AS existing_guard_function_compatible,
  to_regprocedure('public.enqueue_lab_reservation_notification()') IS NOT NULL
    AS existing_notification_function_present,
  to_regprocedure('public.validate_workspace_lab_reservation_labs()') IS NOT NULL
    AS workspace_lab_validation_function_present,
  to_regprocedure('public.guard_workspace_lab_count_change()') IS NOT NULL
    AS workspace_lab_count_guard_function_present,
  CASE
    WHEN to_regprocedure('public.enqueue_lab_reservation_notification()') IS NULL
      THEN true
    ELSE (
      SELECT p.prorettype = 'trigger'::regtype
      FROM pg_proc p
      WHERE p.oid = to_regprocedure('public.enqueue_lab_reservation_notification()')
    )
  END AS existing_notification_function_compatible,
  CASE
    WHEN to_regprocedure('public.validate_workspace_lab_reservation_labs()') IS NULL THEN true
    ELSE (SELECT p.prorettype = 'trigger'::regtype FROM pg_proc p
          WHERE p.oid = to_regprocedure('public.validate_workspace_lab_reservation_labs()'))
  END AS workspace_lab_validation_function_compatible,
  CASE
    WHEN to_regprocedure('public.guard_workspace_lab_count_change()') IS NULL THEN true
    ELSE (SELECT p.prorettype = 'trigger'::regtype FROM pg_proc p
          WHERE p.oid = to_regprocedure('public.guard_workspace_lab_count_change()'))
  END AS workspace_lab_count_guard_function_compatible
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
    """Return blockers for the live ReservaLab schema contract through migration 137."""
    blockers: list[str] = []
    relations = snapshot["relations"]
    reservation_exists = relations.get("lab_reservations") is not None
    migration_history = {
        str(row.get("version")): str(row.get("filename"))
        for row in snapshot["migration_history"]
    }
    for version, expected_filename in _EXPECTED_RESERVALAB_MIGRATIONS.items():
        actual_filename = migration_history.get(version)
        if actual_filename is not None and actual_filename != expected_filename:
            blockers.append(
                f"migration {version} ledger identity mismatch: expected "
                f"{expected_filename}, found {actual_filename}"
            )

    migration_133_applied = (
        migration_history.get("133") == _EXPECTED_RESERVALAB_MIGRATIONS["133"]
    )
    functions = snapshot["functions"]
    required_functions_by_migration = {
        "133": (
            "existing_manage_function_present",
            "existing_notification_function_present",
        ),
        "135": ("existing_workspace_function_present",),
        "136": ("existing_guard_function_present",),
        "137": (
            "workspace_lab_validation_function_present",
            "workspace_lab_count_guard_function_present",
        ),
    }
    for version, function_keys in required_functions_by_migration.items():
        if version in migration_history:
            for function_key in function_keys:
                if not functions.get(function_key):
                    blockers.append(
                        f"migration {version} is recorded as applied but "
                        f"function {function_key} is missing"
                    )

    if reservation_exists and not migration_133_applied:
        blockers.append(
            "public.lab_reservations exists but migration 133 is not recorded "
            "with its expected filename in public.schema_migrations; refusing "
            "to infer or adopt an unknown schema"
        )
    if not reservation_exists and migration_133_applied:
        blockers.append(
            "migration 133 is recorded as applied but public.lab_reservations is missing"
        )

    if reservation_exists and migration_133_applied:
        actual_columns = {
            str(row["column_name"]): (str(row["udt_name"]), str(row["is_nullable"]))
            for row in snapshot["reservation_columns"]
        }
        for column, expected in _REQUIRED_RESERVATION_COLUMNS.items():
            actual = actual_columns.get(column)
            if actual != expected:
                blockers.append(
                    f"public.lab_reservations.{column} expected {expected}, "
                    f"found {actual or 'missing'}"
                )

        relation_state = snapshot["reservation_relation"]
        if (
            relation_state.get("relrowsecurity") is not True
            or relation_state.get("relforcerowsecurity") is not True
        ):
            blockers.append("public.lab_reservations must have RLS enabled and forced")

        constraints = set(snapshot["reservation_constraints"])
        required_constraints = ["lab_reservations_valid_interval"]
        if "137" not in migration_history:
            required_constraints.append("lab_reservations_valid_labs")
        elif "lab_reservations_valid_labs" in constraints:
            blockers.append(
                "migration 137 is recorded but legacy fixed constraint "
                "lab_reservations_valid_labs is still present"
            )
        for constraint in required_constraints:
            if constraint not in constraints:
                blockers.append(f"public.lab_reservations is missing constraint {constraint}")

        if "137" in migration_history:
            if "trg_validate_workspace_lab_reservation_labs" not in set(
                snapshot["reservation_triggers"]
            ):
                blockers.append(
                    "public.lab_reservations is missing trigger "
                    "trg_validate_workspace_lab_reservation_labs"
                )
            if "trg_guard_workspace_lab_count_change" not in set(
                snapshot["workspace_triggers"]
            ):
                blockers.append(
                    "public.workspaces is missing trigger "
                    "trg_guard_workspace_lab_count_change"
                )

        policies = {
            str(row.get("policyname")): str(row.get("cmd"))
            for row in snapshot["reservation_policies"]
        }
        for policy, command in (
            ("lab_reservations_select", "SELECT"),
            ("lab_reservations_insert", "INSERT"),
            ("lab_reservations_update", "UPDATE"),
        ):
            if policies.get(policy) != command:
                blockers.append(
                    f"public.lab_reservations is missing compatible RLS policy {policy}"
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

    if "137" in migration_history and columns.get(("workspaces", "lab_count")) not in {"int2", "int4"}:
        blockers.append(
            "public.workspaces.lab_count expected int2 or int4, "
            "found missing or incompatible"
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

    compatibility_keys = [
        "existing_manage_function_compatible", "existing_workspace_function_compatible",
        "existing_guard_function_compatible", "existing_notification_function_compatible",
    ]
    if "137" in migration_history:
        compatibility_keys.extend((
            "workspace_lab_validation_function_compatible",
            "workspace_lab_count_guard_function_compatible",
        ))
    for key in compatibility_keys:
        if not snapshot["functions"].get(key):
            blockers.append(f"existing ReservaLab function has incompatible return type: {key}")

    for key in ("anon_role", "authenticated_role", "service_role"):
        if int(snapshot["database_roles"].get(key) or 0) != 1:
            blockers.append(f"PostgreSQL role {key} is missing")

    return blockers


def read_snapshot(api: ManagementAPI) -> dict:
    """Collect only catalog and prerequisite-row SELECTs from the target."""
    relations = _one(api, _RELATIONS_SQL)
    reservation_exists = relations.get("lab_reservations") is not None
    return {
        "relations": relations,
        "columns": api.query(_COLUMNS_SQL) or [],
        "roles": _one(api, _ROLES_SQL),
        "role_permission_unique": _one(api, _ROLE_PERMISSION_UNIQUE_SQL),
        "functions": _one(api, _FUNCTIONS_SQL),
        "database_roles": _one(api, _ROLES_EXIST_SQL),
        "migration_history": api.query(_MIGRATION_HISTORY_SQL) or [],
        "reservation_columns": api.query(_RESERVATION_COLUMNS_SQL) or [],
        "reservation_relation": _one(api, _RESERVATION_RELATION_SQL)
            if reservation_exists else {},
        "reservation_constraints": [
            row.get("conname") for row in (api.query(_RESERVATION_CONSTRAINTS_SQL) or [])
        ] if reservation_exists else [],
        "reservation_policies": api.query(_RESERVATION_POLICIES_SQL) or [],
        "reservation_triggers": [
            row.get("tgname") for row in (api.query(_RESERVATION_TRIGGERS_SQL) or [])
        ] if reservation_exists else [],
        "workspace_triggers": [
            row.get("tgname") for row in (api.query(_WORKSPACE_TRIGGERS_SQL) or [])
        ],
    }



def success_message(snapshot: Mapping) -> str:
    """Describe the actual reservation-table state after a successful preflight."""
    if snapshot["relations"].get("lab_reservations") is None:
        reservation_status = "public.lab_reservations ainda não existe"
    else:
        reservation_status = (
            "public.lab_reservations validada conforme ao ledger e ao contrato 133–137"
        )
    return (
        "[production-schema-preflight] PASS: dependências, tipos, funções, "
        f"roles, índice RBAC e contrato ReservaLab compatíveis; {reservation_status}."
    )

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
        snapshot = read_snapshot(api)
        blockers = validate_snapshot(snapshot)
    except (ApiError, TargetEnvironmentError, RuntimeError, OSError) as exc:
        print(f"[production-schema-preflight] BLOCK: {exc}", file=sys.stderr)
        return 1

    if blockers:
        print("[production-schema-preflight] BLOCK: precondições incompatíveis", file=sys.stderr)
        for blocker in blockers:
            print(f"[production-schema-preflight] - {blocker}", file=sys.stderr)
        return 1

    print(success_message(snapshot))
    return 0


if __name__ == "__main__":
    sys.exit(main())
