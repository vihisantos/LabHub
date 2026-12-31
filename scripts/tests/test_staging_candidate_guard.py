"""Pure shared staging collision and promotion tests (no database)."""
from pathlib import Path
import sys

import pytest

SCRIPTS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS))

from ci.staging_candidate_guard import plan, PREVERIFIED, RECONCILE_133, has_verified_applied_candidate  # noqa: E402

NAME = "122_chamados_queue_revisions.sql"
DIGEST = "a" * 64
BLOB = PREVERIFIED[NAME]
CANDIDATES = {"122": (NAME, DIGEST, BLOB)}
CURRENT = {"121": ("121_base.sql", "b" * 64), "122": (NAME, DIGEST)}
APPLIED_BASE = [{"version": "121", "filename": "121_base.sql"}]
APPLIED = APPLIED_BASE + [{"version": "122", "filename": NAME}]
RESERVED = [{"version": "122", "filename": NAME, "sha256": DIGEST}]
VERIFIED = [dict(RESERVED[0], verified_commit="c" * 40)]


def test_pr_reserves_new_candidate_and_accepts_same_retry():
    assert plan(CANDIDATES, CURRENT, APPLIED_BASE, [], "pull_request") == [("122", NAME, DIGEST)]
    assert plan(CANDIDATES, CURRENT, APPLIED, RESERVED, "pull_request") == []


def test_migration_135_reconciliation_is_exact_and_requires_catalog_attestation():
    from ci.staging_candidate_guard import RECONCILE_135
    policy = RECONCILE_135["135"]
    name = policy["filename"]
    candidates = {"135": (name, policy["current_sha256"], policy["blob_sha1"])}
    current = {"135": (name, policy["current_sha256"])}
    applied = [{"version": "135", "filename": name}]
    fingerprints = [{"version": "135", "filename": name, "sha256": policy["reserved_sha256"]}]
    assert plan(candidates, current, applied, fingerprints, "pull_request", {"135"}) == []
    # The actual failed round-trip left no ledger row; exact catalog proof is
    # the only path that may adopt this already-applied candidate.
    assert plan(candidates, current, applied, [], "pull_request", {"135"}) == [("135", name, policy["current_sha256"])]
    # Migration 135's reserved and current hashes are identical, so the
    # exact fingerprint is safe even without semantic reconciliation.
    assert plan(candidates, current, applied, fingerprints, "pull_request") == []
    # A genuinely different legacy fingerprint remains a hard collision
    # unless the exact catalog reconciliation is explicitly supplied.
    wrong = [dict(fingerprints[0], sha256="f" * 64)]
    with pytest.raises(ValueError, match="fingerprint collision"):
        plan(candidates, current, applied, wrong, "pull_request")
    with pytest.raises(ValueError, match="semantic reconciliation allowlist mismatch"):
        plan(candidates, current, applied, wrong, "pull_request", {"135"})


def test_migration_135_catalog_verifier_rejects_missing_function():
    from ci import staging_candidate_guard as guard
    class FakeAPI:
        def query(self, _sql):
            return []
    with pytest.raises(ValueError, match="Staging 135 reconciliation failed"):
        guard.verify_staging_reservalab_workspace_enabled(FakeAPI())


def test_migration_135_catalog_verifier_accepts_exact_function_contract():
    from ci import staging_candidate_guard as guard
    row = {
        "pronargs": 1,
        "return_type": "boolean",
        "is_stable": True,
        "is_security_definer": True,
        "has_safe_search_path": True,
        "definition": """CREATE OR REPLACE FUNCTION public.reservalab_workspace_enabled(ws_id uuid)
        RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
        SET search_path TO 'public' AS $function$
        SELECT EXISTS (SELECT 1 FROM public.workspaces w
          WHERE w.id = ws_id
          AND NOT (COALESCE(w.disabled_apps, '[]'::jsonb) ? 'reservelab')
          AND (public.is_super_admin() OR public.user_belongs_to_workspace(w.id)))
        $function$""",
        "anon_execute": False,
        "authenticated_execute": True,
    }
    class FakeAPI:
        def query(self, sql):
            assert "has_safe_search_path" in sql
            assert "proconfig @>" in sql
            assert "pg_get_functiondef(p.oid) AS definition" in sql
            assert "has_disabled_apps_gate" not in sql
            assert "translate(" not in sql
            return [row]
    guard.verify_staging_reservalab_workspace_enabled(FakeAPI())


@pytest.mark.parametrize(
    "change,expected",
    [
        ("is_stable", "volatility_not_stable"),
        ("is_security_definer", "not_security_definer"),
        ("has_safe_search_path", "search_path_not_pinned_to_public"),
        ("anon_execute", "function EXECUTE grants differ"),
    ],
)
def test_migration_135_catalog_verifier_reports_exact_security_mismatch(change, expected):
    from ci import staging_candidate_guard as guard
    row = {
        "pronargs": 1, "return_type": "boolean", "is_stable": True,
        "is_security_definer": True, "has_safe_search_path": True,
        "definition": """CREATE OR REPLACE FUNCTION public.reservalab_workspace_enabled(ws_id uuid)
        RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
        SET search_path TO 'public' AS $function$
        SELECT EXISTS (SELECT 1 FROM public.workspaces w
          WHERE w.id = ws_id
          AND NOT (COALESCE(w.disabled_apps, '[]'::jsonb) ? 'reservelab')
          AND (public.is_super_admin() OR public.user_belongs_to_workspace(w.id)))
        $function$""",
        "anon_execute": False, "authenticated_execute": True,
    }
    row[change] = False if change != "anon_execute" else True
    class FakeAPI:
        def query(self, _sql):
            return [row]
    with pytest.raises(ValueError, match=expected):
        guard.verify_staging_reservalab_workspace_enabled(FakeAPI())


def test_migration_135_catalog_verifier_rejects_wrong_body_and_acl():
    from ci import staging_candidate_guard as guard
    row = {"pronargs": 1, "return_type": "boolean", "provolatile": "s",
           "prosecdef": True, "proconfig": ["search_path=public"],
           "definition": "CREATE FUNCTION public.reservalab_workspace_enabled(ws_id uuid) RETURNS boolean AS 'SELECT true' LANGUAGE sql",
           "anon_execute": True, "authenticated_execute": True}
    class FakeAPI:
        def query(self, _sql):
            return [row]
    with pytest.raises(ValueError, match="Staging 135 reconciliation failed"):
        guard.verify_staging_reservalab_workspace_enabled(FakeAPI())



def test_migration_136_already_applied_candidate_requires_explicit_reconciliation():
    from ci.staging_candidate_guard import RECONCILE_136, RECONCILIATIONS

    # The production reconciliation dispatcher iterates RECONCILIATIONS;
    # keeping 136 only in its side constant silently bypasses its verifier.
    assert RECONCILIATIONS["136"] == RECONCILE_136["136"]
    policy = RECONCILIATIONS["136"]
    name = policy["filename"]
    digest = "d" * 64
    blob = policy["blob_sha1"]
    candidates = {"136": (name, digest, blob)}
    current = {"136": (name, digest)}
    applied = [{"version": "136", "filename": name}]

    # The catalog reconciliation is the only way to adopt an applied file
    # whose fingerprint ledger row is absent.
    assert plan(candidates, current, applied, [], "pull_request", {"136"}) == [
        ("136", name, digest)
    ]
    assert plan(
        candidates, current, applied,
        [{"version": "136", "filename": name, "sha256": digest}],
        "pull_request", {"136"},
    ) == []
    with pytest.raises(ValueError, match="fingerprint collision"):
        plan(
            candidates, current, applied,
            [{"version": "136", "filename": name, "sha256": "f" * 64}],
            "pull_request", {"136"},
        )


def test_migration_136_catalog_verifier_checks_function_trigger_and_acl():
    from ci import staging_candidate_guard as guard

    row = {
        "pronargs": 0, "return_type": "trigger", "language": "plpgsql",
        "is_security_definer": True, "has_safe_search_path": True,
        "definition": """CREATE OR REPLACE FUNCTION public.guard_lab_reservation_conflict()
        RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
        AS $function$ BEGIN
          IF TG_OP = 'INSERT' AND NEW.status NOT IN ('ativa', 'pendente') THEN
            RAISE EXCEPTION 'lab_reservation_initial_status_must_be_active';
          END IF;
          PERFORM pg_advisory_xact_lock(hashtextextended(NEW.workspace_id::text, 0));
          IF NEW.status IN ('ativa', 'pendente') AND EXISTS (
            SELECT 1 FROM public.lab_reservations existing
            WHERE existing.workspace_id = NEW.workspace_id
              AND existing.data = NEW.data AND existing.labs && NEW.labs
              AND existing.horario_inicio < NEW.horario_fim
              AND existing.horario_fim > NEW.horario_inicio
          ) THEN RAISE EXCEPTION 'lab_reservation_conflict'; END IF;
          NEW.updated_at := clock_timestamp(); RETURN NEW;
        END $function$""",
        "anon_execute": False, "authenticated_execute": False,
        "service_role_execute": True,
    }
    trigger = {
        "tgname": "trg_guard_lab_reservation_conflict",
        "tgenabled": "O",
        "definition": "CREATE TRIGGER trg_guard_lab_reservation_conflict BEFORE INSERT OR UPDATE ON public.lab_reservations FOR EACH ROW EXECUTE FUNCTION public.guard_lab_reservation_conflict()",
    }

    class FakeAPI:
        def __init__(self):
            self.calls = 0

        def query(self, sql):
            self.calls += 1
            if "pg_get_functiondef(p.oid) AS definition" in sql:
                assert "has_safe_search_path" in sql
                return [row]
            assert "pg_get_triggerdef(t.oid) AS definition" in sql
            return [trigger]

    guard.verify_staging_reservalab_conflict_guard(FakeAPI())


def test_migration_136_catalog_verifier_rejects_missing_or_disabled_trigger():
    from ci import staging_candidate_guard as guard

    row = {
        "pronargs": 0, "return_type": "trigger", "language": "plpgsql",
        "is_security_definer": True, "has_safe_search_path": True,
        "definition": """CREATE OR REPLACE FUNCTION public.guard_lab_reservation_conflict()
        RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
        AS $function$ BEGIN
          PERFORM pg_advisory_xact_lock(hashtextextended(NEW.workspace_id::text, 0));
          IF NEW.status NOT IN ('ativa', 'pendente') THEN RETURN NEW; END IF;
          IF NEW.status IN ('ativa', 'pendente') AND EXISTS (
            SELECT 1 FROM public.lab_reservations existing
            WHERE existing.workspace_id = NEW.workspace_id
              AND existing.data = NEW.data AND existing.labs && NEW.labs
              AND existing.horario_inicio < NEW.horario_fim
              AND existing.horario_fim > NEW.horario_inicio
          ) THEN RAISE EXCEPTION 'lab_reservation_conflict'; END IF;
          NEW.updated_at := clock_timestamp(); RETURN NEW;
        END $function$""",
        "anon_execute": False, "authenticated_execute": False,
        "service_role_execute": True,
    }

    class FakeAPI:
        def query(self, sql):
            if "pg_get_functiondef(p.oid) AS definition" in sql:
                return [row]
            return [{"tgname": "trg_guard_lab_reservation_conflict",
                     "tgenabled": "D",
                     "definition": "CREATE TRIGGER trg_guard_lab_reservation_conflict BEFORE INSERT OR UPDATE ON public.lab_reservations"}]

    with pytest.raises(ValueError, match="trigger attachment differs"):
        guard.verify_staging_reservalab_conflict_guard(FakeAPI())


def test_migration_155_reconciliation_is_exact_and_requires_catalog_attestation():
    from ci.staging_candidate_guard import RECONCILE_155, RECONCILIATIONS

    assert RECONCILIATIONS["155"] == RECONCILE_155["155"]
    policy = RECONCILE_155["155"]
    name = policy["filename"]
    candidates = {"155": (name, policy["current_sha256"], policy["blob_sha1"])}
    current = {"155": (name, policy["current_sha256"])}
    applied = [{"version": "155", "filename": name}]
    old_fingerprint = [{
        "version": "155", "filename": name, "sha256": policy["reserved_sha256"],
    }]

    assert plan(candidates, current, applied, old_fingerprint, "pull_request", {"155"}) == []
    with pytest.raises(ValueError, match="semantic reconciliation allowlist mismatch"):
        plan(candidates, current, applied, [
            dict(old_fingerprint[0], sha256="f" * 64),
        ], "pull_request", {"155"})
    with pytest.raises(ValueError, match="semantic reconciliation allowlist mismatch"):
        plan(
            candidates, {"155": (name, "c" * 64)}, applied,
            old_fingerprint, "pull_request", {"155"},
        )


def test_migration_155_catalog_verifier_rejects_missing_functions():
    from ci import staging_candidate_guard as guard

    class FakeAPI:
        def query(self, _sql):
            return []

    with pytest.raises(ValueError, match="Staging 155 reconciliation failed"):
        guard.verify_staging_waitlist_guard(FakeAPI())


def test_manual_122_exact_preverified_blob_only():
    assert plan(CANDIDATES, CURRENT, APPLIED, [], "pull_request") == [("122", NAME, DIGEST)]
    with pytest.raises(ValueError, match="no verified fingerprint"):
        plan({"122": (NAME, DIGEST, "f" * 40)}, CURRENT, APPLIED, [], "pull_request")



def test_roundtrip_can_adopt_only_exact_already_applied_unreserved_candidate():
    name = "135_restore_reservalab_workspace_enabled.sql"
    digest = "d" * 64
    blob = "e" * 40
    candidates = {"135": (name, digest, blob)}
    current = {"135": (name, digest)}
    applied = [{"version": "135", "filename": name}]

    # Ordinary PR validation remains fail-closed: no arbitrary adoption.
    with pytest.raises(ValueError, match="no verified fingerprint"):
        plan(candidates, current, applied, [], "pull_request")

    # Only the post-artifact-round-trip verification path opts into adoption.
    assert plan(
        candidates, current, applied, [], "pull_request",
        allow_applied_unreserved=True,
    ) == [("135", name, digest)]

    # A different applied filename for the same version remains a hard block.
    with pytest.raises(ValueError, match="outside this commit"):
        plan(
            candidates, current, [{"version": "135", "filename": "135_other.sql"}],
            [], "pull_request", allow_applied_unreserved=True,
        )

def test_manual_132_exact_preverified_blob_only():
    name = "132_halloween_seasonal_theme.sql"
    digest = "e" * 64
    blob = PREVERIFIED[name]
    candidates = {"132": (name, digest, blob)}
    current = {"132": (name, digest)}
    applied = [{"version": "132", "filename": name}]
    assert plan(candidates, current, applied, [], "pull_request") == [("132", name, digest)]
    with pytest.raises(ValueError, match="no verified fingerprint"):
        plan({"132": (name, digest, "f" * 40)}, current, applied, [], "pull_request")


def test_manual_132_can_be_adopted_only_when_applied_and_exact_blob():
    name = "132_halloween_seasonal_theme.sql"
    digest = "e" * 64
    blob = PREVERIFIED[name]
    candidates = {"132": (name, digest, blob)}
    current = {"132": (name, digest)}
    with pytest.raises(ValueError, match="no verified fingerprint"):
        plan({"132": (name, digest, "f" * 40)}, current,
             [{"version": "132", "filename": name}], [], "pull_request")


@pytest.mark.parametrize("change", ["filename", "sha256"])
def test_other_candidate_cannot_reuse_version(change):
    other = dict(RESERVED[0], **{change: "different"})
    with pytest.raises(ValueError, match="fingerprint collision"):
        plan(CANDIDATES, CURRENT, APPLIED_BASE, [other], "pull_request")


def test_fingerprint_collision_reports_both_identities_without_bypassing_guard():
    reserved = [{"version": "133", "filename": "133_lab_reservations.sql",
                 "sha256": "1" * 64}]
    current = {"133": ("133_lab_reservations.sql", "2" * 64)}
    with pytest.raises(ValueError) as exc:
        plan({}, current, [], reserved, "pull_request")
    message = str(exc.value)
    assert "version 133" in message
    assert "sha256=" + "1" * 64 in message
    assert "sha256=" + "2" * 64 in message
    assert "reconcile the exact SQL previously applied" in message


def test_migration_133_reconciliation_requires_exact_old_and_current_hashes():
    policy = RECONCILE_133["133"]
    name = policy["filename"]
    candidates = {"133": (name, policy["current_sha256"], policy["blob_sha1"])}
    current = {"133": (name, policy["current_sha256"])}
    applied = [{"version": "133", "filename": name}]
    fingerprints = [{
        "version": "133", "filename": name, "sha256": policy["reserved_sha256"],
    }]
    assert plan(
        candidates, current, applied, fingerprints, "pull_request", {"133"}
    ) == []
    with pytest.raises(ValueError, match="fingerprint collision"):
        plan(candidates, current, applied, fingerprints, "pull_request")
    wrong = [dict(fingerprints[0], sha256="f" * 64)]
    with pytest.raises(ValueError, match="semantic reconciliation allowlist mismatch"):
        plan(candidates, current, applied, wrong, "pull_request", {"133"})


def test_applied_other_pr_is_blocked():
    with pytest.raises(ValueError, match="outside this commit"):
        plan({}, {"121": CURRENT["121"]}, APPLIED, [], "pull_request")


def test_main_requires_reserved_and_applied_candidate():
    assert plan(CANDIDATES, CURRENT, APPLIED, VERIFIED, "push") == []
    with pytest.raises(ValueError, match="not prevalidated"):
        plan(CANDIDATES, CURRENT, APPLIED, RESERVED, "push")
    with pytest.raises(ValueError, match="not prevalidated"):
        plan(CANDIDATES, CURRENT, APPLIED, [], "push")
    with pytest.raises(ValueError, match="not prevalidated"):
        plan(CANDIDATES, CURRENT, APPLIED_BASE, VERIFIED, "push")


def test_reservation_from_other_pr_blocks_even_before_apply():
    with pytest.raises(ValueError, match="fingerprint collision"):
        plan({}, {"121": CURRENT["121"]}, APPLIED_BASE, RESERVED, "pull_request")

def test_later_main_push_cannot_bypass_failed_premerge():
    with pytest.raises(ValueError, match="not prevalidated"):
        plan({}, CURRENT, APPLIED, RESERVED, "push")
    assert plan({}, CURRENT, APPLIED, VERIFIED, "push") == []


def test_can_append_after_previous_candidate_was_verified_and_applied():
    extra = ("123_extra.sql", "b" * 64, "d" * 40)
    candidates = {**CANDIDATES, "123": extra}
    current = {**CURRENT, "123": extra[:2]}
    assert plan(candidates, current, APPLIED, VERIFIED, "pull_request") == [
        ("123", extra[0], extra[1])
    ]


def test_cannot_append_to_unverified_candidate():
    extra = ("123_extra.sql", "b" * 64, "d" * 40)
    candidates = {**CANDIDATES, "123": extra}
    current = {**CURRENT, "123": extra[:2]}
    with pytest.raises(ValueError, match="unmerged candidate"):
        plan(candidates, current, APPLIED, RESERVED, "pull_request")


@pytest.mark.parametrize("state,conclusion,job_result,should_pass", [
    ("completed", "success", "success", True),
    ("in_progress", None, "success", False),
    ("completed", "failure", "failure", False),
    ("completed", "success", "skipped", False),
])
def test_main_delivery_guard(monkeypatch, state, conclusion, job_result, should_pass):
    from ci import staging_candidate_guard as guard

    sha = "c" * 40
    monkeypatch.setattr(guard, "_main_head_sha", lambda *_args: sha)
    monkeypatch.setattr(guard, "_migrations_workflow_id", lambda *_args: 42)

    def fake_get(url, token, params):
        if url.endswith("/workflows/42/runs"):
            assert params["head_sha"] == sha
            return {"workflow_runs": [{"id": 123, "head_sha": sha,
                                       "head_branch": "main", "event": "push",
                                       "status": state, "conclusion": conclusion}]}
        assert url.endswith("/runs/123/jobs")
        return {"jobs": [{"name": "Apply pending migrations to Production",
                          "status": "completed", "conclusion": job_result}]}

    monkeypatch.setattr(guard, "_get_json", fake_get)
    if should_pass:
        guard.require_main_settled(sha, api_url="https://api.github.com", repo="owner/repo", token="fake")
    else:
        with pytest.raises(ValueError):
            guard.require_main_settled(sha, api_url="https://api.github.com", repo="owner/repo", token="fake")


def test_main_delivery_guard_rejects_outdated_base(monkeypatch):
    from ci import staging_candidate_guard as guard
    monkeypatch.setattr(guard, "_main_head_sha", lambda *_args: "d" * 40)
    with pytest.raises(ValueError, match="no longer main"):
        guard.require_main_settled("c" * 40, api_url="https://api.github.com", repo="owner/repo", token="fake")


def test_append_to_same_verified_candidate_does_not_require_main_delivery():
    from ci.staging_candidate_guard import has_verified_applied_candidate

    extra = ("123_extra.sql", "b" * 64, "d" * 40)
    candidates = {**CANDIDATES, "123": extra}
    current = {**CURRENT, "123": extra[:2]}
    assert has_verified_applied_candidate(candidates, current, APPLIED, VERIFIED)
    assert not has_verified_applied_candidate(candidates, current, APPLIED_BASE, VERIFIED)
    assert not has_verified_applied_candidate({"123": extra}, current, APPLIED, VERIFIED)


def test_staging_lab_constraint_accepts_catalog_equivalent_lab01_lab02_check():
    from ci.staging_candidate_guard import verify_lab_array_constraint

    definition = """CHECK ((((cardinality(labs) >= 1) AND (cardinality(labs) <= 2))
        AND (labs <@ ARRAY['LAB01'::text, 'LAB02'::text])
        AND (cardinality(labs) = (
          CASE WHEN ('LAB01'::text = ANY (labs)) THEN 1 ELSE 0 END +
          CASE WHEN ('LAB02'::text = ANY (labs)) THEN 1 ELSE 0 END
        ))))"""
    assert verify_lab_array_constraint(definition)


def test_staging_lab_constraint_rejects_unrestricted_or_wrong_lab_values():
    from ci.staging_candidate_guard import verify_lab_array_constraint

    assert not verify_lab_array_constraint(
        "CHECK (cardinality(labs) >= 1 AND cardinality(labs) <= 2)"
    )
    assert not verify_lab_array_constraint(
        "CHECK (labs <@ ARRAY['LAB01'::text, 'LAB03'::text])"
    )


@pytest.mark.parametrize(
    "apply_conclusion,validation_conclusion,expected",
    [
        ("skipped", "success", True),
        ("success", "success", False),
        ("failure", "success", False),
        ("skipped", "failure", False),
    ],
)
def test_main_guard_allows_only_proven_failure_before_staging_apply(
    monkeypatch, apply_conclusion, validation_conclusion, expected
):
    from ci import staging_candidate_guard as guard

    sha = "c" * 40
    monkeypatch.setattr(guard, "_main_head_sha", lambda *_args: sha)
    monkeypatch.setattr(guard, "_migrations_workflow_id", lambda *_args: 42)

    def fake_get(url, token, params):
        if url.endswith("/workflows/42/runs"):
            return {"workflow_runs": [{
                "id": 123, "head_sha": sha, "head_branch": "main",
                "event": "push", "status": "completed", "conclusion": "failure",
            }]}
        assert url.endswith("/runs/123/jobs")
        return {"jobs": [
            {"name": "Validate on disposable PostgreSQL 17",
             "status": "completed", "conclusion": validation_conclusion},
            {"name": "Stage migrations (dry-run, apply, integration, health)",
             "status": "completed", "conclusion": "failure", "steps": [
                 {"name": "Apply pending migrations to Staging (pending only)",
                  "status": "completed", "conclusion": apply_conclusion},
             ]},
            {"name": "Apply pending migrations to Production",
             "status": "completed", "conclusion": "skipped"},
        ]}

    monkeypatch.setattr(guard, "_get_json", fake_get)
    if expected:
        guard.require_main_settled(
            sha, api_url="https://api.github.com", repo="owner/repo", token="fake"
        )
    else:
        with pytest.raises(ValueError, match="main production migration job"):
            guard.require_main_settled(
                sha, api_url="https://api.github.com", repo="owner/repo", token="fake"
            )


def test_migration_156_is_the_only_allowed_forward_repair_for_155():
    import hashlib
    from ci.staging_candidate_guard import REPAIR_156, RECONCILE_155

    path = SCRIPTS.parent / "supabase" / "migrations" / REPAIR_156["filename"]
    data = path.read_bytes()
    blob = hashlib.sha1(
        b"blob " + str(len(data)).encode() + b"\0" + data,
        usedforsecurity=False,
    ).hexdigest()
    assert blob == REPAIR_156["blob_sha1"]

    old = RECONCILE_155["155"]
    repair = REPAIR_156
    candidates = {
        "155": (old["filename"], old["current_sha256"], old["blob_sha1"]),
        "156": (repair["filename"], "d" * 64, repair["blob_sha1"]),
    }
    current = {
        "155": (old["filename"], old["current_sha256"]),
        "156": (repair["filename"], "d" * 64),
    }
    applied = [{"version": "155", "filename": old["filename"]}]
    fingerprints = [{
        "version": "155", "filename": old["filename"],
        "sha256": old["reserved_sha256"],
    }]
    assert plan(candidates, current, applied, fingerprints, "pull_request", {"155"}) == [
        ("156", repair["filename"], "d" * 64)
    ]

    # A different file reusing version 156 cannot use the repair exception.
    wrong_candidates = dict(candidates)
    wrong_candidates["156"] = ("156_other.sql", "d" * 64, "f" * 40)
    wrong_current = dict(current)
    wrong_current["156"] = ("156_other.sql", "d" * 64)
    with pytest.raises(ValueError, match="unmerged candidate"):
        plan(wrong_candidates, wrong_current, applied, fingerprints, "pull_request", {"155"})


def test_migration_155_pre_repair_verifier_allows_only_missing_second_function_and_trigger():
    from ci import staging_candidate_guard as guard

    first = {
        "proname": "notify_lab_waitlist_on_release",
        "pronargs": 0,
        "return_type": "trigger",
        "is_security_definer": True,
        "has_safe_search_path": True,
        "definition": """CREATE FUNCTION public.notify_lab_waitlist_on_release()
          RETURNS trigger SECURITY DEFINER SET search_path TO 'public' AS $function$
          BEGIN
            IF OLD.status NOT IN ('ativa', 'pendente') THEN RETURN NEW; END IF;
            SELECT 1 FROM public.lab_reservation_requests q WHERE q.status = 'pendente';
            SELECT 1 FROM public.lab_reservation_maintenance_requests m;
            PERFORM public.notification_create_with_outbox('{}'::jsonb, '{}'::jsonb);
            FOR UPDATE;
            RETURN NEW;
          END $function$""",
        "anon_execute": False,
        "authenticated_execute": False,
        "service_role_execute": True,
    }

    class FakeAPI:
        def __init__(self):
            self.calls = 0

        def query(self, sql):
            self.calls += 1
            if "pg_get_functiondef(p.oid) AS definition" in sql:
                return [first]
            assert "pg_get_triggerdef(t.oid) AS definition" in sql
            return []

    with pytest.raises(ValueError, match="missing trigger function"):
        guard.verify_staging_waitlist_guard(FakeAPI())

    api = FakeAPI()
    guard.verify_staging_waitlist_guard(api, allow_missing_public_rejection=True)
    assert api.calls == 2


def test_migration_156_applied_without_fingerprint_requires_exact_catalog_adoption():
    from ci.staging_candidate_guard import (
        REPAIR_156,
        plan,
        should_reconcile_applied_repair_156,
    )

    name = REPAIR_156["filename"]
    digest = "e" * 64
    candidates = {"156": (name, digest, REPAIR_156["blob_sha1"])}
    current = {"156": (name, digest)}
    applied = [{"version": "156", "filename": name}]

    # Exact applied SQL with no fingerprint is eligible for semantic
    # catalog verification, and only then can the plan adopt it.
    assert should_reconcile_applied_repair_156(candidates, current, applied, [])
    assert plan(candidates, current, applied, [], "pull_request", {"156"}) == [
        ("156", name, digest)
    ]

    # A conflicting fingerprint, altered SQL blob, wrong filename, or
    # unapplied migration must never use the one-time repair path.
    wrong_fingerprint = [{
        "version": "156", "filename": name, "sha256": "f" * 64,
    }]
    assert not should_reconcile_applied_repair_156(
        candidates, current, applied, wrong_fingerprint
    )
    wrong_blob = {"156": (name, digest, "a" * 40)}
    assert not should_reconcile_applied_repair_156(
        wrong_blob, current, applied, []
    )
    wrong_name = {"156": ("156_other.sql", digest, REPAIR_156["blob_sha1"])}
    assert not should_reconcile_applied_repair_156(
        wrong_name, {"156": ("156_other.sql", digest)}, applied, []
    )
    assert not should_reconcile_applied_repair_156(
        candidates, current, [], []
    )



@pytest.mark.parametrize(
    "preflight_conclusion,production_apply_conclusion,staging_job_conclusion,"
    "staging_apply_conclusion,validation_conclusion,expected",
    [
        ("failure", "skipped", "success", "success", "success", True),
        ("success", "skipped", "success", "success", "success", False),
        ("failure", "success", "success", "success", "success", False),
        ("failure", "failure", "success", "success", "success", False),
        ("failure", "skipped", "failure", "success", "success", False),
        ("failure", "skipped", "success", "skipped", "success", False),
        ("failure", "skipped", "success", "success", "failure", False),
    ],
)
def test_main_guard_allows_only_proven_production_preflight_failure_before_apply(
    monkeypatch, preflight_conclusion, production_apply_conclusion,
    staging_job_conclusion, staging_apply_conclusion, validation_conclusion, expected,
):
    from ci import staging_candidate_guard as guard

    sha = "d" * 40
    monkeypatch.setattr(guard, "_main_head_sha", lambda *_args: sha)
    monkeypatch.setattr(guard, "_migrations_workflow_id", lambda *_args: 42)

    def fake_get(url, token, params):
        if url.endswith("/workflows/42/runs"):
            return {"workflow_runs": [{
                "id": 124, "head_sha": sha, "head_branch": "main",
                "event": "push", "status": "completed", "conclusion": "failure",
            }]}
        assert url.endswith("/runs/124/jobs")
        return {"jobs": [
            {"name": "Validate on disposable PostgreSQL 17",
             "status": "completed", "conclusion": validation_conclusion},
            {"name": "Stage migrations (dry-run, apply, integration, health)",
             "status": "completed", "conclusion": staging_job_conclusion, "steps": [
                 {"name": "Apply pending migrations to Staging (pending only)",
                  "status": "completed", "conclusion": staging_apply_conclusion},
             ]},
            {"name": "Apply pending migrations to Production",
             "status": "completed", "conclusion": "failure", "steps": [
                 {"name": "Production ReservaLab schema preflight (read-only)",
                  "status": "completed", "conclusion": preflight_conclusion},
                 {"name": "Apply pending migrations (pending only)",
                  "status": "completed", "conclusion": production_apply_conclusion},
             ]},
        ]}

    monkeypatch.setattr(guard, "_get_json", fake_get)
    if expected:
        guard.require_main_settled(
            sha, api_url="https://api.github.com", repo="owner/repo", token="fake"
        )
    else:
        with pytest.raises(ValueError, match="main production migration job"):
            guard.require_main_settled(
                sha, api_url="https://api.github.com", repo="owner/repo", token="fake"
            )
