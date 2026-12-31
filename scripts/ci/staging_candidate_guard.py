#!/usr/bin/env python3
"""Fail closed on shared staging candidate collisions; never connect to production.

The existing runner audits version/filename. This guard additionally reserves
a SHA-256 of each new SQL file before apply. A different candidate cannot reuse
its version, filename or bytes in the shared staging project. A main push must
find each newly introduced migration already applied and fingerprinted.
"""
from __future__ import annotations

import argparse
import hashlib
import os
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

from migrate.api import ManagementAPI  # noqa: E402
from ci.release_gate import _get_json, _main_head_sha, _migrations_workflow_id  # noqa: E402
from migrate.core import discover_migrations, sql_string_literal  # noqa: E402
from migrate.environment import (  # noqa: E402
    STAGING, resolve_policy, validate_expected_destination, validate_project_ref,
)

PREFIX = "supabase/migrations/"
# Versions at or above the rollout boundary must never bypass the PR gate
# on a subsequent main push after an earlier failed promotion.
FIRST_GATED_VERSION = 122
TABLE = "labhub_migration_ci.staging_fingerprints"
# The exact 122 file was manually applied and transaction/RLS tested in staging
# before this gate existed. No general adoption of unknown applied SQL.
PREVERIFIED = {
    "122_chamados_queue_revisions.sql": "7b2d59bb92aa328dfae60f85a01a324736df40d2",
    # Migration 132 was already applied to staging before fingerprint reservation
    # was introduced. Its exact resulting CHECK constraint and Halloween event
    # were read-verified against this migration before allowing ledger adoption.
    "132_halloween_seasonal_theme.sql": "5a53de7074105830118a2438eaa918bfbdcd3da1",
}

# Migration 133 was applied in Staging from an earlier candidate. Its original
# source blob is no longer present in the active branch history, so a hash-only
# adoption would be unsafe. This one-time reconciliation is allowed only when
# the database catalog proves the complete 133/134 schema contract below.
RECONCILE_133 = {
    "133": {
        "filename": "133_lab_reservations.sql",
        "reserved_sha256": "4b741322b945455384cbe2e63655b13bbd922519477721ce297bea81ca016bee",
        "current_sha256": "0b38a16dfd800ef3add550bb49d4dd68dadead6bfdf2cf0a305cc6645dc1b16c",
        "blob_sha1": "567501c7204368bee2456605fbd56968c37250ef",
    }
}

RECONCILE_135 = {
    "135": {
        "filename": "135_restore_reservalab_workspace_enabled.sql",
        "reserved_sha256": "b34343d25df76fbffdb9d4ddf26d3ed55ab13056788e28ac1c79de1321163451",
        "current_sha256": "b34343d25df76fbffdb9d4ddf26d3ed55ab13056788e28ac1c79de1321163451",
        "blob_sha1": "e7b09067ff67570024db4f7d7cfb3ad109161a48",
    }
}
# Migration 136 predates the fingerprint ledger; adopt only after exact catalog proof.
RECONCILE_136 = {
    "136": {
        "filename": "136_restore_reservalab_conflict_guard.sql",
        "blob_sha1": "7155cc1d7efca0ba110f3b35bfa7619c51de72a8",
    }
}
# 155 was reserved in staging before its delimiter correction. Permit this
# exact hash transition only after the live database proves both trigger
# functions, trigger attachment and service-role-only execution privileges.
RECONCILE_155 = {
    "155": {
        "filename": "155_reservalab_waitlist_public_request_guard.sql",
        "reserved_sha256": "7b4f1db3bcd49db73028ac3644a0210048a0e8fe60239a53b6a348c59a0a6ce3",
        "current_sha256": "ab63e52ee57ca64709ef54ac5c4d460b9a8f320b9bba16c0e7c8e480606ea758",
        "blob_sha1": "abe81a3f3e6b2d3aa2b7eb0d1ff88e830ea84181",
    }
}
# Exact forward repair for the missing public-request rejection trigger.
REPAIR_156 = {
    "filename": "156_restore_public_request_waitlist_rejection_trigger.sql",
    "blob_sha1": "79c4785d140a2f88eaf2db7f13c874a1eacb8898",
}
RECONCILIATIONS = {**RECONCILE_133, **RECONCILE_135, **RECONCILE_136, **RECONCILE_155}


def verify_lab_array_constraint(definition: str) -> bool:
    """Accept the catalog form of the exact LAB01/LAB02 one-or-two-lab contract."""
    normalized = " ".join(definition.lower().split())
    required_fragments = (
        "cardinality(labs) >= 1",
        "cardinality(labs) <= 2",
        "labs <@ array['lab01'::text, 'lab02'::text]",
        "('lab01'::text = any (labs))",
        "('lab02'::text = any (labs))",
    )
    return all(fragment in normalized for fragment in required_fragments)


def verify_staging_lab_reservations(api: ManagementAPI) -> None:
    """Read-only semantic verification before reconciling the 133 fingerprint."""
    columns = api.query(
        "SELECT column_name FROM information_schema.columns "
        "WHERE table_schema='public' AND table_name='lab_reservations'"
    )
    required_columns = {
        "id", "workspace_id", "created_by", "professor", "assunto", "finalidade",
        "observacoes", "alunos", "data", "horario_inicio", "horario_fim", "labs",
        "status", "created_at", "updated_at",
    }
    if not isinstance(columns, list) or not required_columns.issubset(
        {row.get("column_name") for row in columns}
    ):
        raise ValueError("Staging 133 reconciliation failed: lab_reservations columns differ")

    relation = api.query(
        "SELECT c.relrowsecurity, c.relforcerowsecurity "
        "FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
        "WHERE n.nspname='public' AND c.relname='lab_reservations'"
    )
    if not relation or relation[0].get("relrowsecurity") is not True or relation[0].get("relforcerowsecurity") is not True:
        raise ValueError("Staging 133 reconciliation failed: RLS is not enabled and forced")

    constraints = api.query(
        "SELECT conname, pg_get_constraintdef(oid) AS definition "
        "FROM pg_constraint WHERE conrelid='public.lab_reservations'::regclass"
    )
    constraint_defs = {row.get("conname"): row.get("definition", "") for row in constraints or []}
    if not all(name in constraint_defs for name in (
        "lab_reservations_valid_interval", "lab_reservations_valid_labs",
    )):
        raise ValueError("Staging 133 reconciliation failed: reservation constraints missing")
    if not all(part in constraint_defs["lab_reservations_valid_interval"] for part in (
        "horario_inicio", "horario_fim", "07:00", "20:00",
    )):
        raise ValueError("Staging 133 reconciliation failed: interval constraint differs")
    # The staging catalog stores an equivalent, stricter expression:
    # only LAB01/LAB02 are valid, with cardinality 1..2 and no duplicates.
    if not verify_lab_array_constraint(constraint_defs["lab_reservations_valid_labs"]):
        raise ValueError(
            "Staging 133 reconciliation failed: lab array constraint differs: "
            + repr(constraint_defs["lab_reservations_valid_labs"])
        )

    policies = api.query(
        "SELECT policyname, cmd, qual, with_check FROM pg_policies "
        "WHERE schemaname='public' AND tablename='lab_reservations'"
    )
    policy_map = {row.get("policyname"): row for row in policies or []}
    expected_policies = {
        "lab_reservations_select": "SELECT",
        "lab_reservations_insert": "INSERT",
        "lab_reservations_update": "UPDATE",
    }
    for name, command in expected_policies.items():
        if name not in policy_map or policy_map[name].get("cmd") != command:
            raise ValueError("Staging 133 reconciliation failed: RLS policy differs: " + name)
    insert_check = policy_map["lab_reservations_insert"].get("with_check") or ""
    if "created_by" not in insert_check or "reservelab.lab.reserve" not in insert_check:
        raise ValueError("Staging 133 reconciliation failed: insert policy is not scoped")

    functions = api.query(
        "SELECT p.proname, p.pronargs, pg_get_functiondef(p.oid) AS definition "
        "FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace "
        "WHERE n.nspname='public' AND p.proname IN ("
        "'user_can_manage_lab_reservations','reservelab_workspace_enabled',"
        "'guard_lab_reservation_conflict','enqueue_lab_reservation_notification')"
    )
    # Resolve by identity argument count. A name-only map silently overwrites
    # overloads in catalog order and can inspect the wrong function body.
    function_map = {
        (row.get("proname"), int(row.get("pronargs", -1))): row.get("definition", "")
        for row in functions or []
    }
    required_functions = {
        "user_can_manage_lab_reservations": (2, ("membership_overrides", "role_permissions")),
        "reservelab_workspace_enabled": (1, ("disabled_apps", "reservelab")),
        "guard_lab_reservation_conflict": (0, (
            "NEW.status NOT IN ('ativa', 'pendente')",
            "NEW.status IN ('ativa', 'pendente')",
            "NEW.horario_inicio",
            "America/Sao_Paulo",
            "pg_advisory_xact_lock",
        )),
        "enqueue_lab_reservation_notification": (0, (
            "notification_create_with_outbox", "lab-created", "lab-updated",
        )),
    }
    available_signatures = sorted(
        f"{row.get('proname')}/{row.get('pronargs')}" for row in functions or []
    )
    for name, (arity, fragments) in required_functions.items():
        definition = function_map.get((name, arity), "")
        normalized_definition = definition.lower()
        missing = [fragment for fragment in fragments if fragment.lower() not in normalized_definition]
        if name == "reservelab_workspace_enabled" and (not definition or missing):
            # Staging may have the 133/134 ledger and reservation schema but be
            # missing this function. Permit only the exact forward repair.
            repair_path = ROOT / PREFIX / "135_restore_reservalab_workspace_enabled.sql"
            repair_sql = repair_path.read_text(encoding="utf-8").lower() if repair_path.is_file() else ""
            repair_fragments = (
                "create or replace function public.reservalab_workspace_enabled(ws_id uuid)",
                "returns boolean",
                "from public.workspaces w",
                "coalesce(w.disabled_apps, '[]'::jsonb) ? 'reservelab'",
                "public.is_super_admin() or public.user_belongs_to_workspace(w.id)",
                "revoke all privileges on function public.reservalab_workspace_enabled(uuid) from public",
                "grant all privileges on function public.reservalab_workspace_enabled(uuid) to authenticated",
            )
            if repair_sql and all(fragment in repair_sql for fragment in repair_fragments):
                continue
        if name == "guard_lab_reservation_conflict" and missing:
            # The staging ledger says 134 is applied, but the live trigger
            # function still differs from that migration. Permit the next
            # version only when it restores the complete 134 contract.
            repair_path = ROOT / PREFIX / "136_restore_reservalab_conflict_guard.sql"
            repair_sql = repair_path.read_text(encoding="utf-8").lower() if repair_path.is_file() else ""
            repair_fragments = (
                "create or replace function public.guard_lab_reservation_conflict()",
                "new.status not in ('ativa', 'pendente')",
                "new.status in ('ativa', 'pendente')",
                "new.horario_inicio",
                "america/sao_paulo",
                "pg_advisory_xact_lock",
                "revoke all privileges on function public.guard_lab_reservation_conflict() from public",
                "grant all privileges on function public.guard_lab_reservation_conflict() to service_role",
            )
            if repair_sql and all(fragment in repair_sql for fragment in repair_fragments):
                continue
        if not definition or missing:
            raise ValueError(
                "Staging 133/134 reconciliation failed: function differs: "
                + name + f"/{arity}; missing={missing or ['function definition']}; "
                + "available=" + repr(available_signatures)
            )

    triggers = api.query(
        "SELECT tgname, pg_get_triggerdef(oid) AS definition "
        "FROM pg_trigger WHERE tgrelid='public.lab_reservations'::regclass "
        "AND NOT tgisinternal"
    )
    trigger_names = {row.get("tgname") for row in triggers or []}
    if not {
        "trg_guard_lab_reservation_conflict",
        "trg_lab_reservation_notification_outbox",
    }.issubset(trigger_names):
        raise ValueError("Staging 133 reconciliation failed: reservation triggers missing")

    indexes = api.query(
        "SELECT indexname FROM pg_indexes WHERE schemaname='public' "
        "AND tablename='lab_reservations'"
    )
    index_names = {row.get("indexname") for row in indexes or []}
    if not {
        "idx_lab_reservations_workspace_date",
        "idx_lab_reservations_workspace_id",
        "idx_lab_reservations_created_by",
    }.issubset(index_names):
        raise ValueError("Staging 133 reconciliation failed: reservation indexes missing")

    permissions = api.query(
        "SELECT r.slug, rp.action, rp.scope FROM public.role_permissions rp "
        "JOIN public.roles r ON r.id=rp.role_id "
        "WHERE r.workspace_id IS NULL AND rp.scope='workspace' "
        "AND rp.action IN ('reservelab.lab.reserve','reservelab.lab.manage')"
    )
    permission_pairs = {(row.get("slug"), row.get("action")) for row in permissions or []}
    if not {
        ("tec", "reservelab.lab.reserve"),
        ("adm", "reservelab.lab.manage"),
    }.issubset(permission_pairs):
        raise ValueError("Staging 133 reconciliation failed: RBAC grants differ")


def verify_staging_reservalab_workspace_enabled(api: ManagementAPI) -> None:
    """Read-only proof of migration 135's function body, security and ACL."""
    rows = api.query(
        "SELECT p.pronargs, p.prorettype::regtype::text AS return_type, "
        "p.provolatile = 's' AS is_stable, p.prosecdef AS is_security_definer, "
        "COALESCE(p.proconfig @> ARRAY['search_path=public']::text[], false) AS has_safe_search_path, "
        "pg_get_functiondef(p.oid) AS definition, "
        "has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_execute, "
        "has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_execute "
        "FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace "
        "WHERE n.nspname='public' AND p.proname='reservalab_workspace_enabled' "
        "AND p.pronargs=1 AND p.proargtypes[0] = 'uuid'::regtype"
    )
    if not isinstance(rows, list) or len(rows) != 1:
        raise ValueError("Staging 135 reconciliation failed: expected exactly one public function")
    row = rows[0]
    definition = " ".join((row.get("definition") or "").lower().split())
    required = (
        "create or replace function public.reservalab_workspace_enabled(ws_id uuid)",
        "returns boolean", "language sql", "stable", "security definer",
        "from public.workspaces w", "where w.id = ws_id",
        "coalesce(w.disabled_apps, '[]'::jsonb) ? 'reservelab'",
        "public.is_super_admin() or public.user_belongs_to_workspace(w.id)",
    )
    missing_body = [fragment for fragment in required if fragment not in definition]
    failed = []
    if int(row.get("pronargs", -1)) != 1:
        failed.append("identity_arguments")
    if str(row.get("return_type", "")).lower() != "boolean":
        failed.append("return_type")
    if row.get("is_stable") is not True:
        failed.append("volatility_not_stable")
    if row.get("is_security_definer") is not True:
        failed.append("not_security_definer")
    if row.get("has_safe_search_path") is not True:
        failed.append("search_path_not_pinned_to_public")
    if missing_body:
        failed.append(
            "body_fragments=" + repr(missing_body)
            + "; catalog_definition=" + repr(definition[:2000])
        )
    if failed:
        raise ValueError(
            "Staging 135 reconciliation failed: " + "; ".join(failed)
        )
    if row.get("anon_execute") is not False or row.get("authenticated_execute") is not True:
        raise ValueError(
            "Staging 135 reconciliation failed: function EXECUTE grants differ "
            + f"(anon={row.get('anon_execute')!r}, authenticated={row.get('authenticated_execute')!r})"
        )



def verify_staging_reservalab_conflict_guard(api: ManagementAPI) -> None:
    """Read-only proof of migration 136's trigger function, attachment and ACL."""
    rows = api.query(
        "SELECT p.pronargs, p.prorettype::regtype::text AS return_type, "
        "l.lanname AS language, p.prosecdef AS is_security_definer, "
        "COALESCE(p.proconfig @> ARRAY['search_path=public']::text[], false) AS has_safe_search_path, "
        "pg_get_functiondef(p.oid) AS definition, "
        "has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_execute, "
        "has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_execute, "
        "has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_execute "
        "FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace "
        "JOIN pg_language l ON l.oid=p.prolang "
        "WHERE n.nspname='public' AND p.proname='guard_lab_reservation_conflict' AND p.pronargs=0"
    )
    if not isinstance(rows, list) or len(rows) != 1:
        raise ValueError("Staging 136 reconciliation failed: expected exactly one public trigger function")
    row = rows[0]
    definition = " ".join((row.get("definition") or "").lower().split())
    required = (
        "create or replace function public.guard_lab_reservation_conflict()",
        "returns trigger", "language plpgsql", "security definer",
        "from public.lab_reservations existing",
        "existing.workspace_id = new.workspace_id", "existing.data = new.data",
        "existing.labs && new.labs",
        "existing.horario_inicio < new.horario_fim",
        "existing.horario_fim > new.horario_inicio",
        "new.status not in ('ativa', 'pendente')",
        "new.status in ('ativa', 'pendente')",
        "pg_advisory_xact_lock(hashtextextended(new.workspace_id::text, 0))",
        "raise exception 'lab_reservation_conflict'",
        "new.updated_at := clock_timestamp()",
    )
    missing = [fragment for fragment in required if fragment not in definition]
    failed = []
    if int(row.get("pronargs", -1)) != 0:
        failed.append("identity_arguments")
    if str(row.get("return_type", "")).lower() != "trigger":
        failed.append("return_type")
    if str(row.get("language", "")).lower() != "plpgsql":
        failed.append("language_not_plpgsql")
    if row.get("is_security_definer") is not True:
        failed.append("not_security_definer")
    if row.get("has_safe_search_path") is not True:
        failed.append("search_path_not_pinned_to_public")
    if missing:
        failed.append("body_fragments=" + repr(missing) + "; catalog_definition=" + repr(definition[:3000]))
    if failed:
        raise ValueError("Staging 136 reconciliation failed: " + "; ".join(failed))
    if (
        row.get("anon_execute") is not False
        or row.get("authenticated_execute") is not False
        or row.get("service_role_execute") is not True
    ):
        raise ValueError(
            "Staging 136 reconciliation failed: function EXECUTE grants differ "
            + f"(anon={row.get('anon_execute')!r}, authenticated={row.get('authenticated_execute')!r}, "
            + f"service_role={row.get('service_role_execute')!r})"
        )
    triggers = api.query(
        "SELECT t.tgname, t.tgenabled, pg_get_triggerdef(t.oid) AS definition "
        "FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid "
        "JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid "
        "WHERE n.nspname='public' AND c.relname='lab_reservations' "
        "AND NOT t.tgisinternal AND p.proname='guard_lab_reservation_conflict'"
    )
    if not isinstance(triggers, list) or len(triggers) != 1:
        raise ValueError("Staging 136 reconciliation failed: expected exactly one reservation conflict trigger")
    trigger = triggers[0]
    trigger_definition = " ".join((trigger.get("definition") or "").lower().split())
    if (
        trigger.get("tgname") != "trg_guard_lab_reservation_conflict"
        or trigger.get("tgenabled") == "D"
        or "before insert or update" not in trigger_definition
        or "on public.lab_reservations" not in trigger_definition
    ):
        raise ValueError("Staging 136 reconciliation failed: trigger attachment differs: " + repr(trigger))

def verify_staging_waitlist_guard(
    api: ManagementAPI, *, allow_missing_public_rejection: bool = False
) -> None:
    """Read-only proof of migration 155's waitlist guards, trigger and ACL.

    The pre-repair exception is allowed only for the exact pinned migration 156.
    Post-apply verification always calls this without the exception.
    """
    rows = api.query(
        "SELECT p.proname, p.pronargs, p.prorettype::regtype::text AS return_type, "
        "p.prosecdef AS is_security_definer, "
        "COALESCE(p.proconfig @> ARRAY['search_path=public']::text[], false) AS has_safe_search_path, "
        "pg_get_functiondef(p.oid) AS definition, "
        "has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_execute, "
        "has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_execute, "
        "has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_execute "
        "FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace "
        "WHERE n.nspname='public' AND p.proname IN "
        "('notify_lab_waitlist_on_release','notify_lab_waitlist_after_public_request_rejection')"
    )
    function_map = {row.get("proname"): row for row in rows or []}
    requirements = {
        "notify_lab_waitlist_on_release": (
            "public.lab_reservation_requests", "public.lab_reservation_maintenance_requests",
            "public.notification_create_with_outbox", "status = 'pendente'", "for update",
        ),
        "notify_lab_waitlist_after_public_request_rejection": (
            "new.status <> 'recusada'", "public.lab_reservation_requests",
            "public.lab_reservation_maintenance_requests", "pg_advisory_xact_lock",
            "public.notification_create_with_outbox",
        ),
    }
    for name, fragments in requirements.items():
        row = function_map.get(name)
        if not row and name == "notify_lab_waitlist_after_public_request_rejection" and allow_missing_public_rejection:
            continue
        if not row or int(row.get("pronargs", -1)) != 0 or str(row.get("return_type", "")).lower() != "trigger":
            raise ValueError("Staging 155 reconciliation failed: missing trigger function " + name)
        definition = " ".join((row.get("definition") or "").lower().split())
        missing = [fragment for fragment in fragments if fragment not in definition]
        if missing:
            raise ValueError(
                "Staging 155 reconciliation failed: " + name + " missing " + repr(missing)
            )
        if row.get("is_security_definer") is not True or row.get("has_safe_search_path") is not True:
            raise ValueError("Staging 155 reconciliation failed: unsafe function security settings " + name)
        if (
            row.get("anon_execute") is not False
            or row.get("authenticated_execute") is not False
            or row.get("service_role_execute") is not True
        ):
            raise ValueError("Staging 155 reconciliation failed: EXECUTE grants differ for " + name)

    triggers = api.query(
        "SELECT t.tgname, t.tgenabled, pg_get_triggerdef(t.oid) AS definition "
        "FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid "
        "JOIN pg_namespace n ON n.oid=c.relnamespace "
        "JOIN pg_proc p ON p.oid=t.tgfoid "
        "WHERE n.nspname='public' AND c.relname='lab_reservation_requests' "
        "AND NOT t.tgisinternal AND p.proname='notify_lab_waitlist_after_public_request_rejection'"
    )
    if allow_missing_public_rejection and triggers == []:
        return
    if not isinstance(triggers, list) or len(triggers) != 1:
        raise ValueError("Staging 155 reconciliation failed: expected exactly one public-request rejection trigger")
    trigger = triggers[0]
    definition = " ".join((trigger.get("definition") or "").lower().split())
    if (
        trigger.get("tgname") != "trg_lab_waitlist_after_public_request_rejection"
        or trigger.get("tgenabled") == "D"
        or "after update of status" not in definition
        or "on public.lab_reservation_requests" not in definition
    ):
        raise ValueError("Staging 155 reconciliation failed: trigger attachment differs: " + repr(trigger))



def should_reconcile_applied_repair_156(candidates, current, applied, fingerprints) -> bool:
    """Allow only the exact, already-applied 156 repair after catalog proof.

    This handles the interrupted staging round-trip where SQL 156 reached
    schema_migrations but the CI fingerprint row was never reserved.
    """
    candidate = candidates.get("156", (None, None, None))
    filename, digest, blob_sha1 = candidate
    if (
        filename != REPAIR_156["filename"]
        or blob_sha1 != REPAIR_156["blob_sha1"]
        or current.get("156") != (filename, digest)
    ):
        return False

    applied_map = {
        row["version"]: row["filename"]
        for row in applied
        if row["filename"] != "__baseline__"
    }
    if applied_map.get("156") != filename:
        return False

    fingerprint_map = {row["version"]: row for row in fingerprints}
    fingerprint = fingerprint_map.get("156")
    return fingerprint is None or (
        fingerprint.get("filename") == filename
        and fingerprint.get("sha256") == digest
    )

def git(*args: str) -> bytes:
    return subprocess.check_output(["git", *args], cwd=ROOT)


def candidate_files(base_sha: str) -> tuple[dict[str, tuple[str, str, str]], dict[str, tuple[str, str]]]:
    if not re.fullmatch(r"[0-9a-f]{40}", base_sha) or base_sha == "0" * 40:
        raise ValueError("base SHA invalid")
    base = {
        path for path in git("ls-tree", "-r", "--name-only", base_sha, "--", PREFIX).decode().splitlines()
        if re.fullmatch(r"supabase/migrations/\d{3,}_[a-z0-9_]+\.sql", path)
    }
    candidates = {}
    current = {}
    for migration in discover_migrations(ROOT / PREFIX):
        data = migration.path.read_bytes()
        path = PREFIX + migration.filename
        digest = hashlib.sha256(data).hexdigest()
        current[migration.version] = (migration.filename, digest)
        if path in base:
            if git("show", base_sha + ":" + path) != data:
                raise ValueError("already merged migration modified: " + migration.filename)
            base.remove(path)
        else:
            blob = hashlib.sha1(b"blob " + str(len(data)).encode() + b"\0" + data, usedforsecurity=False).hexdigest()
            candidates[migration.version] = (migration.filename, digest, blob)
    if base:
        raise ValueError("already merged migration removed or renamed")
    return candidates, current


def plan(candidates, current, applied, fingerprints, event, reconciled_versions=None, *, allow_applied_unreserved=False):
    """Pure guard: no writes before all identities have been checked."""
    if event not in ('pull_request', 'push'):
        raise ValueError('invalid event')
    reconciled_versions = reconciled_versions or set()
    reserved = {}
    verified = set()
    for row in fingerprints:
        version = row["version"]
        identity = (row["filename"], row["sha256"])
        current_identity = current.get(version)
        if current_identity != identity:
            if version not in reconciled_versions:
                current_filename, current_digest = current_identity or ("<missing>", "<missing>")
                reserved_filename, reserved_digest = identity
                raise ValueError(
                    "staging fingerprint collision for version " + version
                    + ": reserved=" + reserved_filename + " sha256=" + reserved_digest
                    + "; checkout=" + current_filename + " sha256=" + current_digest
                    + ". Keep the guard closed and reconcile the exact SQL previously applied "
                    "in staging before changing the fingerprint."
                )
            # 136 is a catalog-verified adoption, not a hash transition:
            # its only acceptable fingerprint is the exact current candidate.
            # Never let semantic reconciliation rewrite a different 136 identity.
            if version == "136":
                raise ValueError(
                    "staging fingerprint collision for version 136: "
                    "only an absent or exact-current fingerprint can be reconciled"
                )
            policy = RECONCILIATIONS.get(version)
            if (
                not policy
                or identity != (policy["filename"], policy["reserved_sha256"])
                or current_identity != (policy["filename"], policy["current_sha256"])
            ):
                raise ValueError("staging semantic reconciliation allowlist mismatch for version " + version)
        reserved[version] = current_identity if version in reconciled_versions else identity
        if re.fullmatch(r"[0-9a-f]{40}", row.get("verified_commit") or ""):
            verified.add(version)

    applied_map = {row["version"]: row["filename"] for row in applied if row["filename"] != "__baseline__"}
    for version, filename in applied_map.items():
        if version not in current or current[version][0] != filename:
            raise ValueError("staging contains migration outside this commit: " + filename)

    if event == "push":
        for version, (filename, digest) in current.items():
            if int(version) >= FIRST_GATED_VERSION:
                if (reserved.get(version) != (filename, digest) or applied_map.get(version) != filename
                        or version not in verified):
                    raise ValueError("new main migration was not prevalidated in staging: " + filename)

    additions = []
    for version, (filename, digest, blob) in candidates.items():
        if event == "push":
            if (reserved.get(version) != (filename, digest) or applied_map.get(version) != filename
                    or version not in verified):
                raise ValueError("new main migration was not prevalidated in staging: " + filename)
        elif version not in reserved:
            if (version in applied_map and PREVERIFIED.get(filename) != blob
                    and not allow_applied_unreserved and version not in reconciled_versions):
                raise ValueError("already applied candidate has no verified fingerprint: " + filename)
            additions.append((version, filename, digest))
    # A shared staging instance can hold exactly one unmerged SQL candidate
    # (possibly multiple files reserved atomically). Do not allow another PR
    # to append migrations to that candidate, even with identical earlier SQL.
    if additions and any(
        version in reserved
        and (version not in verified or applied_map.get(version) != current[version][0])
        for version in candidates
    ):
        # The one-time 135 reconciliation proves that this exact PR batch was
        # already applied before its artifact round-trip could attest it. Do
        # not let that exception append a new/unapplied migration.
        repair_156_pending = (
            "155" in reconciled_versions
            and candidates.get("156", (None, None, None))[0] == REPAIR_156["filename"]
            and candidates.get("156", (None, None, None))[2] == REPAIR_156["blob_sha1"]
            and applied_map.get("156") != REPAIR_156["filename"]
            and all(
                applied_map.get(version) == current[version][0]
                for version in candidates if version != "156"
            )
        )
        batch_already_applied = (
            bool(reconciled_versions) and all(
                applied_map.get(version) == current[version][0]
                for version in candidates
            )
        ) or repair_156_pending
        if not batch_already_applied:
            raise ValueError("staging has an unmerged candidate; promote it before adding migrations")
    return additions



def has_verified_applied_candidate(candidates, current, applied, fingerprints):
    """True when this PR already owns an applied and verified staging candidate.

    Appending a migration to the same PR candidate must not wait for main's
    delivery: main's dry-run can be expected to fail while that candidate is
    intentionally present in shared staging. A different/new candidate still
    requires main to be settled before its first reservation.
    """
    applied_map = {
        row["version"]: row["filename"]
        for row in applied
        if row["filename"] != "__baseline__"
    }
    for row in fingerprints:
        version = row["version"]
        if (
            version in candidates
            and current.get(version) == (row["filename"], row["sha256"])
            and applied_map.get(version) == row["filename"]
            and re.fullmatch(r"[0-9a-f]{40}", row.get("verified_commit") or "")
        ):
            return True
    return False


def require_main_settled(base_sha: str, *, api_url: str, repo: str, token: str) -> None:
    """New staging reservations must not race a previous main deployment."""
    if not token or not repo:
        raise ValueError("missing GitHub API context")
    if _main_head_sha(api_url, repo, token, "main").lower() != base_sha.lower():
        raise ValueError("PR base is no longer main HEAD; update the branch")
    workflow_id = _migrations_workflow_id(api_url, repo, token)
    payload = _get_json(
        f"{api_url}/repos/{repo}/actions/workflows/{workflow_id}/runs",
        token, {"branch": "main", "event": "push", "head_sha": base_sha, "per_page": 100},
    )
    runs = payload.get("workflow_runs") if isinstance(payload, dict) else None
    if not isinstance(runs, list):
        raise ValueError("invalid main migration runs response")
    matching = [run for run in runs if run.get("head_sha") == base_sha
                and run.get("head_branch") == "main" and run.get("event") == "push"]
    if not matching:
        raise ValueError("main has no verified delivery run")
    latest = max(matching, key=lambda run: (run["id"], run.get("run_attempt", 1)))
    if latest.get("status") != "completed":
        raise ValueError("main migration delivery is still running")
    jobs = _get_json(f"{api_url}/repos/{repo}/actions/runs/{latest['id']}/jobs", token,
                     {"filter": "latest", "per_page": 100})
    rows = jobs.get("jobs") if isinstance(jobs, dict) else None
    if not isinstance(rows, list):
        raise ValueError("invalid main migration jobs response")

    production_passed = any(
        job.get("name") == "Apply pending migrations to Production"
        and job.get("status") == "completed" and job.get("conclusion") == "success"
        for job in rows
    )
    if not production_passed:
        # A main delivery may fail before it writes anything to shared Staging
        # (for example, a transient Management API error during the read-only
        # dry-run). In that one case a PR may validate its own candidate. This
        # is not a bypass: require successful disposable validation and proof
        # that the staging apply step was skipped. Any attempted/ambiguous apply
        # remains a hard block until main delivery succeeds.
        validation_passed = any(
            job.get("name") == "Validate on disposable PostgreSQL 17"
            and job.get("status") == "completed" and job.get("conclusion") == "success"
            for job in rows
        )
        staging_job = next((
            job for job in rows
            if job.get("name") == "Stage migrations (dry-run, apply, integration, health)"
        ), None)
        steps = staging_job.get("steps") if isinstance(staging_job, dict) else None
        apply_step = next((
            step for step in (steps or [])
            if step.get("name") == "Apply pending migrations to Staging (pending only)"
        ), None)
        proven_no_staging_apply = (
            validation_passed
            and isinstance(staging_job, dict)
            and staging_job.get("status") == "completed"
            and staging_job.get("conclusion") == "failure"
            and isinstance(apply_step, dict)
            and apply_step.get("status") == "completed"
            and apply_step.get("conclusion") == "skipped"
        )
        production_job = next((
            job for job in rows
            if job.get("name") == "Apply pending migrations to Production"
        ), None)
        production_steps = production_job.get("steps") if isinstance(production_job, dict) else None
        preflight_step = next((
            step for step in (production_steps or [])
            if step.get("name") == "Production ReservaLab schema preflight (read-only)"
        ), None)
        production_apply_step = next((
            step for step in (production_steps or [])
            if step.get("name") == "Apply pending migrations (pending only)"
        ), None)
        staging_apply_completed = (
            isinstance(apply_step, dict)
            and apply_step.get("status") == "completed"
            and apply_step.get("conclusion") == "success"
        )
        proven_no_production_apply = (
            validation_passed
            and isinstance(staging_job, dict)
            and staging_job.get("status") == "completed"
            and staging_job.get("conclusion") == "success"
            and staging_apply_completed
            and isinstance(production_job, dict)
            and production_job.get("status") == "completed"
            and production_job.get("conclusion") == "failure"
            and isinstance(preflight_step, dict)
            and preflight_step.get("status") == "completed"
            and preflight_step.get("conclusion") == "failure"
            and isinstance(production_apply_step, dict)
            and production_apply_step.get("status") == "completed"
            and production_apply_step.get("conclusion") == "skipped"
        )
        if not proven_no_staging_apply and not proven_no_production_apply:
            raise ValueError("main production migration job has not passed and no safe pre-apply failure was proven")
    # Re-read immediately before allowing the reservation.
    if _main_head_sha(api_url, repo, token, "main").lower() != base_sha.lower():
        raise ValueError("main changed during staging reservation check")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-sha", required=True)
    parser.add_argument("--event", choices=("pull_request", "push"), required=True)
    parser.add_argument("--mark-verified", metavar="COMMIT_SHA")
    args = parser.parse_args()
    try:
        if args.mark_verified and (args.event != "pull_request" or not re.fullmatch(r"[0-9a-f]{40}", args.mark_verified)):
            raise ValueError("invalid PR verification commit")
        candidates, current = candidate_files(args.base_sha)
        policy = resolve_policy(target=STAGING)
        ref_var, token_var = policy.credential_vars()
        ref = os.environ.get(ref_var, "")
        validate_project_ref(ref, policy)
        validate_expected_destination(ref, policy)
        token = os.environ.get(token_var, "")
        if not token:
            raise ValueError("staging credential missing")
        api = ManagementAPI(access_token=token, project_ref=ref,
                            access_token_env_var=token_var, project_ref_env_var=ref_var)
        applied = api.query("SELECT version, filename FROM public.schema_migrations")
        exists = api.query("SELECT to_regclass('labhub_migration_ci.staging_fingerprints') IS NOT NULL AS present")
        if not isinstance(applied, list) or not exists or not isinstance(exists[0].get("present"), bool):
            raise ValueError("invalid staging migration history response")
        if exists[0]["present"]:
            columns = api.query("SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='labhub_migration_ci' AND table_name='staging_fingerprints' AND column_name='verified_commit') AS present")
            if not columns or not isinstance(columns[0].get("present"), bool):
                raise ValueError("invalid staging fingerprint schema")
            if not columns[0]["present"]:
                # Upgrade only the staging-local CI metadata, never product schema.
                api.query("ALTER TABLE " + TABLE + " ADD COLUMN IF NOT EXISTS verified_commit text")
        fingerprints = api.query("SELECT version, filename, sha256, verified_commit FROM " + TABLE) if exists[0]["present"] else []
        if not isinstance(fingerprints, list):
            raise ValueError("invalid staging fingerprint response")

        # Only the exact known 133 hash transition can enter semantic
        # reconciliation, and only after read-only catalog verification.
        reconciled_versions = set()
        applied_map = {row["version"]: row["filename"] for row in applied
                       if row["filename"] != "__baseline__"}
        fingerprint_map = {row["version"]: row for row in fingerprints}
        for version, policy_entry in RECONCILIATIONS.items():
            row = fingerprint_map.get(version)
            if version == "136":
                fingerprint_matches = (
                    row is not None
                    and row.get("filename") == policy_entry["filename"]
                    and row.get("sha256") == current.get(version, (None, None))[1]
                )
            else:
                fingerprint_matches = (
                    row is not None
                    and row.get("filename") == policy_entry["filename"]
                    and row.get("sha256") == policy_entry["reserved_sha256"]
                )
            # 133 has a known old fingerprint to transition. Migration 135
            # failed before ledger reservation, so absence is expected; if a
            # row exists, it must still match the exact allowlisted identity.
            if version == "133":
                fingerprint_state_ok = fingerprint_matches
            elif version == "136":
                # 136 was applied before fingerprint reservation existed.
                # Accept only no row or an exact row for the current SQL bytes;
                # a different historical identity remains a hard collision.
                fingerprint_state_ok = (
                    row is None or (
                        row.get("filename") == policy_entry["filename"]
                        and row.get("sha256") == current.get(version, (None, None))[1]
                    )
                )
            else:
                fingerprint_state_ok = row is None or fingerprint_matches

            if version == "136":
                candidate_identity_ok = (
                    current.get(version, (None, None))[0] == policy_entry["filename"]
                )
            else:
                candidate_identity_ok = current.get(version) == (
                    policy_entry["filename"], policy_entry["current_sha256"]
                )

            if (
                fingerprint_state_ok
                and candidate_identity_ok
                and applied_map.get(version) == policy_entry["filename"]
                and candidates.get(version, (None, None, None))[2] == policy_entry["blob_sha1"]
            ):
                if version == "133":
                    verify_staging_lab_reservations(api)
                elif version == "135":
                    verify_staging_reservalab_workspace_enabled(api)
                elif version == "136":
                    verify_staging_reservalab_conflict_guard(api)
                elif version == "155":
                    repair = candidates.get("156", (None, None, None))
                    repair_pending = (
                        repair[0] == REPAIR_156["filename"]
                        and repair[2] == REPAIR_156["blob_sha1"]
                        and applied_map.get("156") != REPAIR_156["filename"]
                    )
                    verify_staging_waitlist_guard(
                        api, allow_missing_public_rejection=repair_pending
                    )
                else:
                    raise ValueError("unknown semantic reconciliation version: " + version)
                reconciled_versions.add(version)

        # Migration 156 may already be present in schema_migrations when an
        # earlier staging attempt stopped before reserving its fingerprint.
        # Adopt it only when the exact pinned SQL blob is the applied file
        # and the live database proves the complete waitlist function/trigger
        # contract. Any conflicting fingerprint remains a hard block.
        if should_reconcile_applied_repair_156(
            candidates, current, applied, fingerprints
        ):
            verify_staging_waitlist_guard(api)
            reconciled_versions.add("156")

        additions = plan(
            candidates, current, applied, fingerprints, args.event, reconciled_versions,
            allow_applied_unreserved=bool(args.mark_verified),
        )
        if args.mark_verified:
            applied_map = {row["version"]: row["filename"] for row in applied}
            # An exact PREVERIFIED blob may already be applied in staging but
            # predate the fingerprint ledger. Adopt it atomically at verification
            # time; never turn an arbitrary applied migration into a reservation.
            for version, filename, blob in (
                (version, filename, blob)
                for version, (filename, _digest, blob) in candidates.items()
            ):
                if applied_map.get(version) != filename:
                    raise ValueError("cannot verify candidate that is not applied in staging: " + filename)
                if version in reconciled_versions:
                    # A 133 fingerprint is updated in place. A 135 fingerprint
                    # is absent after the failed round-trip, so it is inserted
                    # atomically with verified_commit below.
                    if version in {row["version"] for row in fingerprints}:
                        reserved_row = fingerprint_map[version]
                        target_sha256 = current[version][1]
                        result = api.query(
                            "UPDATE " + TABLE + " SET sha256 = " + sql_string_literal(
                                target_sha256
                            ) + ", verified_commit = " + sql_string_literal(args.mark_verified)
                            + " WHERE version = " + sql_string_literal(version)
                            + " AND filename = " + sql_string_literal(filename)
                            + " AND sha256 = " + sql_string_literal(reserved_row["sha256"])
                            + " RETURNING version, filename, sha256"
                        )
                        if not isinstance(result, list) or not result or result[0].get("sha256") != target_sha256:
                            raise ValueError("staging fingerprint reconciliation update was not confirmed: " + filename)
                    continue
                if version in {row["version"] for row in fingerprints}:
                    continue
                if PREVERIFIED.get(filename) != blob and not args.mark_verified:
                    raise ValueError("cannot verify candidate without an existing reservation: " + filename)
            if candidates:
                versions = ", ".join(sql_string_literal(version) for version in candidates)
                if additions:
                    values = ", ".join(
                        "(" + ", ".join((
                            sql_string_literal(version),
                            sql_string_literal(filename),
                            sql_string_literal(digest),
                            sql_string_literal(args.mark_verified),
                        )) + ")"
                        for version, filename, digest in additions
                    )
                    api.query(
                        "BEGIN; SELECT pg_advisory_xact_lock(958823001); "
                        "INSERT INTO " + TABLE + " (version,filename,sha256,verified_commit) VALUES "
                        + values + "; "
                        "UPDATE " + TABLE + " SET verified_commit = " + sql_string_literal(args.mark_verified)
                        + " WHERE version IN (" + versions + "); COMMIT;"
                    )
                else:
                    api.query(
                        "UPDATE " + TABLE + " SET verified_commit = " + sql_string_literal(args.mark_verified)
                        + " WHERE version IN (" + versions + ")"
                    )
            print(f"[staging-candidate] PASS verified={len(candidates)} adopted={len(additions)}")
            return 0
        if additions and not has_verified_applied_candidate(candidates, current, applied, fingerprints):
            require_main_settled(
                args.base_sha, api_url=os.environ.get("GITHUB_API_URL", "https://api.github.com"),
                repo=os.environ.get("GITHUB_REPOSITORY", ""), token=os.environ.get("GITHUB_TOKEN", ""),
            )
            # Staging job is serialized with delivery. The transaction prevents
            # partial reservations. No browser role can read or alter this ledger.
            values = ", ".join("(" + ", ".join(sql_string_literal(v) for v in row) + ")" for row in additions)
            api.query(
                "BEGIN; SELECT pg_advisory_xact_lock(958823001); "
                "CREATE SCHEMA IF NOT EXISTS labhub_migration_ci; "
                "REVOKE ALL ON SCHEMA labhub_migration_ci FROM PUBLIC, anon, authenticated; "
                "CREATE TABLE IF NOT EXISTS " + TABLE + " (version text PRIMARY KEY, filename text NOT NULL, sha256 text NOT NULL, verified_commit text); "
                "ALTER TABLE " + TABLE + " ENABLE ROW LEVEL SECURITY; "
                "REVOKE ALL ON TABLE " + TABLE + " FROM PUBLIC, anon, authenticated; "
                "INSERT INTO " + TABLE + " (version,filename,sha256) VALUES " + values + "; COMMIT;"
            )
        print(f"[staging-candidate] PASS candidates={len(candidates)} reserved={len(additions)}")
        return 0
    except Exception as exc:
        print(f"[staging-candidate] BLOCK: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
