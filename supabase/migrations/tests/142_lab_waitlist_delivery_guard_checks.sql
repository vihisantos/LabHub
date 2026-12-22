DO $$
DECLARE
  v_definition text;
BEGIN
  IF to_regprocedure('public.lab_waitlist_event_is_current(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'FAIL: função de revalidação da lista de espera ausente';
  END IF;

  SELECT pg_get_functiondef('public.lab_waitlist_event_is_current(uuid,uuid)'::regprocedure)
    INTO v_definition;
  IF v_definition NOT LIKE '%lab_reservation_waitlist%'
     OR v_definition NOT LIKE '%lab_reservations%'
     OR v_definition NOT LIKE '%lab_reservation_blocks%'
     OR v_definition NOT LIKE '%notificada%' THEN
    RAISE EXCEPTION 'FAIL: revalidação não cobre estado, reservas e manutenção';
  END IF;

  IF has_function_privilege('authenticated', 'public.lab_waitlist_event_is_current(uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: authenticated recebeu execução direta da função de entrega';
  END IF;
END $$;
