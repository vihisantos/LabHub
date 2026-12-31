-- A liberação de reserva durante aprovação de manutenção não pode notificar falsamente a lista de espera.
DO $$
DECLARE
  v_definition text;
BEGIN
  SELECT pg_get_functiondef('public.notify_lab_waitlist_on_release()'::regprocedure)
    INTO v_definition;
  IF position('lab_reservation_maintenance_requests' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'FAIL: notificação da lista de espera precisa respeitar pedidos de manutenção pendentes/aprovados';
  END IF;
END $$;
