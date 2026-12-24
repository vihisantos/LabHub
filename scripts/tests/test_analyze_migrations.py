from pathlib import Path
import sys

SCRIPTS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS))

from ci.analyze_migrations import _is_verified_reservalab_approval_constraint_replacement


def test_approval_constraint_replacement_is_allowlisted_only_in_145():
    sql = """
    ALTER TABLE public.lab_reservations
      DROP CONSTRAINT IF EXISTS lab_reservations_status_check,
      ADD CONSTRAINT lab_reservations_status_check
        CHECK (status IN ('pendente', 'ativa', 'rejeitada', 'cancelada', 'concluida')),
      DROP CONSTRAINT IF EXISTS lab_reservations_valid_labs,
      ADD CONSTRAINT lab_reservations_valid_labs
        CHECK (cardinality(labs) BETWEEN 1 AND 20 AND labs <@ ARRAY[
          'LAB01','LAB02','LAB03','LAB04','LAB05','LAB06','LAB07','LAB08','LAB09','LAB10',
          'LAB11','LAB12','LAB13','LAB14','LAB15','LAB16','LAB17','LAB18','LAB19','LAB20'
        ]::text[]);
    """
    assert _is_verified_reservalab_approval_constraint_replacement(
        sql, "supabase/migrations/145_lab_reservation_approval_workflow.sql"
    )


def test_approval_constraint_allowlist_rejects_other_migrations_and_extra_drops():
    sql = """
    ALTER TABLE public.lab_reservations
      DROP CONSTRAINT IF EXISTS lab_reservations_status_check,
      ADD CONSTRAINT lab_reservations_status_check
        CHECK (status IN ('pendente', 'ativa', 'rejeitada', 'cancelada', 'concluida')),
      DROP CONSTRAINT IF EXISTS lab_reservations_valid_labs,
      ADD CONSTRAINT lab_reservations_valid_labs
        CHECK (cardinality(labs) BETWEEN 1 AND 20 AND labs <@ ARRAY[
          'LAB01','LAB02','LAB03','LAB04','LAB05','LAB06','LAB07','LAB08','LAB09','LAB10',
          'LAB11','LAB12','LAB13','LAB14','LAB15','LAB16','LAB17','LAB18','LAB19','LAB20'
        ]::text[]),
      DROP CONSTRAINT IF EXISTS unrelated_constraint;
    """
    assert not _is_verified_reservalab_approval_constraint_replacement(
        sql, "supabase/migrations/145_lab_reservation_approval_workflow.sql"
    )
    assert not _is_verified_reservalab_approval_constraint_replacement(
        sql, "supabase/migrations/137_lab_reservation_audit.sql"
    )

def test_approval_constraint_allowlist_accepts_actual_multiline_migration_shape():
    sql = """
    ALTER TABLE public.lab_reservations
      DROP CONSTRAINT IF EXISTS lab_reservations_status_check,
      ADD CONSTRAINT lab_reservations_status_check
        CHECK (status IN ('pendente', 'ativa', 'rejeitada', 'cancelada', 'concluida'));

    ALTER TABLE public.lab_reservations
      DROP CONSTRAINT IF EXISTS lab_reservations_valid_labs,
      ADD CONSTRAINT lab_reservations_valid_labs
        CHECK (
          cardinality(labs) BETWEEN 1 AND 20
          AND labs <@ ARRAY[
            'LAB01','LAB02','LAB03','LAB04','LAB05','LAB06','LAB07','LAB08','LAB09','LAB10',
            'LAB11','LAB12','LAB13','LAB14','LAB15','LAB16','LAB17','LAB18','LAB19','LAB20'
          ]::text[]
        );
    """
    assert _is_verified_reservalab_approval_constraint_replacement(
        sql, "supabase/migrations/145_lab_reservation_approval_workflow.sql"
    )
