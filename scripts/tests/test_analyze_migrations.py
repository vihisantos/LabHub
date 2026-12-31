from pathlib import Path
import sys

SCRIPTS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS))

from ci.analyze_migrations import (
    _is_verified_reservalab_approval_constraint_replacement,
    _is_verified_reservalab_workspace_lab_count_replacement,
)


def test_workspace_lab_count_replacement_is_allowlisted_only_in_137():
    sql = """
    ALTER TABLE public.workspaces DROP CONSTRAINT IF EXISTS workspaces_lab_count_range;
    ALTER TABLE public.workspaces ADD CONSTRAINT workspaces_lab_count_range CHECK (lab_count BETWEEN 1 AND 20);
    ALTER TABLE public.lab_reservations DROP CONSTRAINT IF EXISTS lab_reservations_valid_labs;
    CREATE OR REPLACE FUNCTION public.validate_workspace_lab_reservation_labs()
    RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.labs IS NULL OR cardinality(NEW.labs) > v_lab_count THEN
        RAISE EXCEPTION 'lab_reservation_invalid_labs_for_workspace';
      END IF;
      RAISE EXCEPTION 'lab_reservation_lab_not_configured';
      RETURN NEW;
    END;
    $$;
    CREATE TRIGGER trg_validate_workspace_lab_reservation_labs
      BEFORE INSERT OR UPDATE ON public.lab_reservations
      FOR EACH ROW EXECUTE FUNCTION public.validate_workspace_lab_reservation_labs();
    CREATE OR REPLACE FUNCTION public.guard_workspace_lab_count_change()
    RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.lab_count < OLD.lab_count THEN
        RAISE EXCEPTION 'lab_reservation_count_below_active_reservations';
      END IF;
      RETURN NEW;
    END;
    $$;
    CREATE TRIGGER trg_guard_workspace_lab_count_change
      BEFORE UPDATE ON public.workspaces
      FOR EACH ROW EXECUTE FUNCTION public.guard_workspace_lab_count_change();
    """
    assert _is_verified_reservalab_workspace_lab_count_replacement(
        sql, "supabase/migrations/137_workspace_lab_count.sql"
    )


def test_workspace_lab_count_allowlist_rejects_extra_drops_and_other_paths():
    sql = """
    ALTER TABLE public.workspaces DROP CONSTRAINT IF EXISTS workspaces_lab_count_range;
    ALTER TABLE public.workspaces ADD CONSTRAINT workspaces_lab_count_range CHECK (lab_count BETWEEN 1 AND 20);
    ALTER TABLE public.lab_reservations DROP CONSTRAINT IF EXISTS lab_reservations_valid_labs;
    CREATE OR REPLACE FUNCTION public.validate_workspace_lab_reservation_labs()
      RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF NEW.labs IS NULL OR cardinality(NEW.labs) > v_lab_count THEN
          RAISE EXCEPTION 'lab_reservation_invalid_labs_for_workspace';
        END IF;
        RAISE EXCEPTION 'lab_reservation_lab_not_configured';
        RETURN NEW;
      END $$;
    CREATE TRIGGER trg_validate_workspace_lab_reservation_labs
      BEFORE INSERT OR UPDATE ON public.lab_reservations
      FOR EACH ROW EXECUTE FUNCTION public.validate_workspace_lab_reservation_labs();
    CREATE OR REPLACE FUNCTION public.guard_workspace_lab_count_change()
      RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF NEW.lab_count < OLD.lab_count THEN
          RAISE EXCEPTION 'lab_reservation_count_below_active_reservations';
        END IF;
        RETURN NEW;
      END $$;
    CREATE TRIGGER trg_guard_workspace_lab_count_change
      BEFORE UPDATE ON public.workspaces
      FOR EACH ROW EXECUTE FUNCTION public.guard_workspace_lab_count_change();
    ALTER TABLE public.workspaces DROP CONSTRAINT IF EXISTS unrelated_constraint;
    """
    assert not _is_verified_reservalab_workspace_lab_count_replacement(
        sql, "supabase/migrations/137_workspace_lab_count.sql"
    )
    assert not _is_verified_reservalab_workspace_lab_count_replacement(
        sql, "supabase/migrations/147_lab_reservation_approval_workflow.sql"
    )


def test_approval_status_replacement_is_allowlisted_only_in_147():
    sql = """
    ALTER TABLE public.lab_reservations DROP CONSTRAINT IF EXISTS lab_reservations_status_check;
    ALTER TABLE public.lab_reservations ADD CONSTRAINT lab_reservations_status_check
      CHECK (status IN ('pendente', 'ativa', 'rejeitada', 'cancelada', 'concluida'));
    """
    assert _is_verified_reservalab_approval_constraint_replacement(
        sql, "supabase/migrations/147_lab_reservation_approval_workflow.sql"
    )


def test_approval_status_allowlist_rejects_extra_drops_and_other_paths():
    sql = """
    ALTER TABLE public.lab_reservations DROP CONSTRAINT IF EXISTS lab_reservations_status_check;
    ALTER TABLE public.lab_reservations ADD CONSTRAINT lab_reservations_status_check
      CHECK (status IN ('pendente', 'ativa', 'rejeitada', 'cancelada', 'concluida'));
    ALTER TABLE public.lab_reservations DROP CONSTRAINT IF EXISTS unrelated_constraint;
    """
    assert not _is_verified_reservalab_approval_constraint_replacement(
        sql, "supabase/migrations/147_lab_reservation_approval_workflow.sql"
    )
    assert not _is_verified_reservalab_approval_constraint_replacement(
        sql, "supabase/migrations/137_workspace_lab_count.sql"
    )
