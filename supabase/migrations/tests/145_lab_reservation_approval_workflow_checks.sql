-- Contrato estrutural do fluxo de solicitação/aprovação do ReservaLab.
DO $$
DECLARE
  v_definition text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='lab_reservations'
      AND column_name='rejection_reason'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='lab_reservations'
      AND column_name='decided_by'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='lab_reservations'
      AND column_name='decided_at'
  ) THEN
    RAISE EXCEPTION 'FAIL: metadados de decisão da solicitação ausentes';
  END IF;

  SELECT pg_get_constraintdef(oid) INTO v_definition
  FROM pg_constraint
  WHERE conrelid='public.lab_reservations'::regclass
    AND conname='lab_reservations_status_check';
  IF v_definition IS NULL
     OR v_definition NOT LIKE '%pendente%'
     OR v_definition NOT LIKE '%rejeitada%'
     OR v_definition NOT LIKE '%ativa%' THEN
    RAISE EXCEPTION 'FAIL: constraint não aceita os estados do fluxo de aprovação';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.lab_reservations'::regclass
      AND conname = 'lab_reservations_valid_labs'
      AND (pg_get_constraintdef(oid) LIKE '%LAB01%'
        OR pg_get_constraintdef(oid) LIKE '%LAB02%')
  ) THEN
    RAISE EXCEPTION 'FAIL: constraint de labs ainda contém IDs fixos';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid='public.lab_reservations'::regclass
      AND tgname='trg_validate_workspace_lab_reservation_labs'
      AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'FAIL: trigger de validação dinâmica por workspace ausente';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public' AND tablename='lab_reservations'
      AND policyname='lab_reservations_insert'
      AND cmd='INSERT'
      AND with_check LIKE '%reservelab.lab.reserve%'
      AND with_check LIKE '%reservelab.lab.manage%'
  ) THEN
    RAISE EXCEPTION 'FAIL: política de criação pendente/ativa ausente';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname='public' AND tablename='lab_reservations'
      AND indexname='idx_lab_reservations_workspace_date'
      AND indexdef LIKE '%pendente%'
  ) THEN
    RAISE EXCEPTION 'FAIL: índice de conflito não inclui solicitações pendentes';
  END IF;
END $$;
