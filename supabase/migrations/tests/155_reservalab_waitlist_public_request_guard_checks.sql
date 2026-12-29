-- A lista de espera só notifica quando não há reservas, pedidos públicos ou manutenções conflitantes.
DO $$
DECLARE
  v_definition text;
BEGIN
  SELECT pg_get_functiondef('public.notify_lab_waitlist_on_release()'::regprocedure)
    INTO v_definition;
  IF position('lab_reservation_maintenance_requests' IN v_definition) = 0
     OR position('lab_reservation_requests' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'FAIL: lista de espera precisa respeitar manutenção e pedidos públicos pendentes';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid='public.lab_reservation_requests'::regclass
      AND tgname='trg_lab_waitlist_after_public_request_rejection'
      AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'FAIL: recusa de pedido público precisa reavaliar a lista de espera';
  END IF;
END $$;
