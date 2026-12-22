-- ReservaLab: rejeita reservas e reagendamentos para horários já passados no dia atual.
-- A migration 133 já foi aplicada em staging; esta migration estende a validação
-- sem alterar o checksum de uma migration anteriormente aplicada.

CREATE OR REPLACE FUNCTION public.guard_lab_reservation_conflict()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.status NOT IN ('ativa', 'pendente') THEN
    RAISE EXCEPTION 'lab_reservation_initial_status_must_be_active'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.data < (timezone('America/Sao_Paulo', now()))::date THEN
    IF TG_OP = 'INSERT' THEN
      RAISE EXCEPTION 'lab_reservation_date_in_past'
        USING ERRCODE = '23514';
    ELSIF NEW.data IS DISTINCT FROM OLD.data THEN
      RAISE EXCEPTION 'lab_reservation_date_in_past'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.data = (timezone('America/Sao_Paulo', now()))::date
     AND NEW.horario_inicio <= (timezone('America/Sao_Paulo', now()))::time THEN
    IF TG_OP = 'INSERT' THEN
      RAISE EXCEPTION 'lab_reservation_start_in_past'
        USING ERRCODE = '23514';
    ELSIF NEW.data IS DISTINCT FROM OLD.data
       OR NEW.horario_inicio IS DISTINCT FROM OLD.horario_inicio THEN
      RAISE EXCEPTION 'lab_reservation_start_in_past'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND (
    NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
    OR NEW.created_by IS DISTINCT FROM OLD.created_by
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  ) THEN
    RAISE EXCEPTION 'lab_reservation_audit_fields_are_immutable'
      USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.workspace_id::text, 0));

  IF NEW.status IN ('ativa', 'pendente') AND EXISTS (
    SELECT 1
    FROM public.lab_reservations existing
    WHERE existing.workspace_id = NEW.workspace_id
      AND existing.data = NEW.data
      AND existing.status IN ('ativa', 'pendente')
      AND existing.id <> NEW.id
      AND existing.labs && NEW.labs
      AND existing.horario_inicio < NEW.horario_fim
      AND existing.horario_fim > NEW.horario_inicio
  ) THEN
    RAISE EXCEPTION 'lab_reservation_conflict'
      USING ERRCODE = 'P0001',
            DETAIL = 'Um dos laboratórios selecionados já possui reserva ativa nesse intervalo.';
  END IF;

  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;


REVOKE ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_conflict() FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_conflict() FROM anon;
REVOKE ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_conflict() FROM authenticated;
GRANT ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_conflict() TO service_role;

COMMENT ON FUNCTION public.guard_lab_reservation_conflict() IS
  'Valida status inicial, datas/horários futuros, imutabilidade, conflito e serialização por workspace.';
