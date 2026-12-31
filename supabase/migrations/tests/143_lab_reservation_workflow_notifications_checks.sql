DO $$
DECLARE
  v_trigger boolean;
  v_definition text;
  v_trigger_definition text;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.lab_reservations'::regclass
      AND tgname = 'trg_lab_reservation_notification_outbox'
      AND NOT tgisinternal
  ) INTO v_trigger;
  IF NOT v_trigger THEN
    RAISE EXCEPTION 'FAIL: trigger de notificações do fluxo de reserva ausente';
  END IF;

  SELECT pg_get_triggerdef(oid) INTO v_trigger_definition
  FROM pg_trigger
  WHERE tgrelid = 'public.lab_reservations'::regclass
    AND tgname = 'trg_lab_reservation_notification_outbox'
    AND NOT tgisinternal;
  IF v_trigger_definition NOT LIKE '%enqueue_lab_reservation_notification%' THEN
    RAISE EXCEPTION 'FAIL: trigger legado não aponta para o fluxo de notificações atualizado';
  END IF;

  SELECT pg_get_functiondef('public.enqueue_lab_reservation_notification()'::regprocedure)
    INTO v_definition;
  IF v_definition NOT LIKE '%reservelab.lab.manage%'
     OR v_definition NOT LIKE '%notification_create_with_outbox%'
     OR v_definition NOT LIKE '%lab-created%'
     OR v_definition NOT LIKE '%lab-updated%'
     OR v_definition NOT LIKE '%membership_overrides%'
     OR v_definition NOT LIKE '%reservationId=%'
     OR v_definition NOT LIKE '%date=%' THEN
    RAISE EXCEPTION 'FAIL: notificações não cobrem NSA, decisões e overrides de permissão';
  END IF;

  IF has_function_privilege('authenticated', 'public.enqueue_lab_reservation_notification()', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: authenticated recebeu execução direta do trigger function';
  END IF;
END $$;
