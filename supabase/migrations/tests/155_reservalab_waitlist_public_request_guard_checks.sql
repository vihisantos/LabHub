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
END $$;
