-- Contratos da migration 154: identidade do solicitante e manutenção sem conflitos omitidos.
DO $$
DECLARE
  v_created_by_not_null boolean;
  v_requester_column boolean;
  v_decision_definition text;
  v_maintenance_definition text;
  v_waitlist_trigger boolean;
BEGIN
  SELECT a.attnotnull INTO v_created_by_not_null
  FROM pg_attribute a
  WHERE a.attrelid = 'public.lab_reservations'::regclass
    AND a.attname = 'created_by' AND NOT a.attisdropped;
  IF NOT COALESCE(v_created_by_not_null, false) THEN
    RAISE EXCEPTION 'FAIL: toda reserva precisa ter created_by obrigatório';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='lab_reservation_requests'
      AND column_name='requester_user_id' AND is_nullable='YES'
  ) INTO v_requester_column;
  IF NOT v_requester_column THEN
    RAISE EXCEPTION 'FAIL: pedido público precisa preservar requester_user_id opcional';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname='public' AND tablename='lab_reservation_requests'
      AND indexname='idx_lab_reservation_requests_requester'
  ) THEN
    RAISE EXCEPTION 'FAIL: requester_user_id precisa de índice completo para a FK';
  END IF;

  SELECT pg_get_functiondef('public.decide_lab_reservation_request(uuid,boolean,text)'::regprocedure)
    INTO v_decision_definition;
  IF position('COALESCE(v_request.requester_user_id, v_actor)' IN v_decision_definition) = 0 THEN
    RAISE EXCEPTION 'FAIL: aprovação deve atribuir a reserva ao solicitante autenticado ou ao NSA';
  END IF;

  SELECT pg_get_functiondef('public.decide_lab_reservation_maintenance_request(uuid,boolean,text,boolean,uuid[],boolean)'::regprocedure)
    INTO v_maintenance_definition;
  IF position('lab_reservation_requests' IN v_maintenance_definition) = 0
     OR position('v_affected_public' IN v_maintenance_definition) = 0 THEN
    RAISE EXCEPTION 'FAIL: manutenção precisa incluir pedidos públicos nos conflitos';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid='public.lab_reservation_maintenance_requests'::regclass
      AND tgname='trg_lab_waitlist_after_maintenance_rejection'
      AND NOT tgisinternal
  ) INTO v_waitlist_trigger;
  IF NOT v_waitlist_trigger THEN
    RAISE EXCEPTION 'FAIL: recusa de manutenção precisa reavaliar a lista de espera';
  END IF;
END $$;
