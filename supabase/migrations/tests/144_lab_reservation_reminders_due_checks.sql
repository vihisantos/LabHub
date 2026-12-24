DO $$
DECLARE
  v_definition text;
BEGIN
  IF to_regprocedure('public.lab_reservation_reminders_due(timestamp with time zone,timestamp with time zone)') IS NULL THEN
    RAISE EXCEPTION 'FAIL: RPC de lembretes de laboratório ausente';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'lab_reservations'
      AND indexname = 'idx_lab_reservations_active_reminder'
  ) THEN
    RAISE EXCEPTION 'FAIL: índice de lembretes de laboratório ausente';
  END IF;

  SELECT pg_get_functiondef(
    'public.lab_reservation_reminders_due(timestamp with time zone,timestamp with time zone)'::regprocedure
  ) INTO v_definition;
  IF v_definition NOT LIKE '%America/Sao_Paulo%'
     OR v_definition NOT LIKE '%status = ''ativa''%'
     OR v_definition NOT LIKE '%LIMIT 1000%' THEN
    RAISE EXCEPTION 'FAIL: RPC não filtra por janela, status ativo e limite seguro';
  END IF;

  IF has_function_privilege('authenticated', 'public.lab_reservation_reminders_due(timestamp with time zone,timestamp with time zone)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: authenticated recebeu execução do produtor periódico';
  END IF;
END $$;
