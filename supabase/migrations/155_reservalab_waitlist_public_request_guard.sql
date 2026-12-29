-- 155: considerar pedidos públicos pendentes ao reavaliar disponibilidade da lista de espera.
BEGIN;

CREATE OR REPLACE FUNCTION public.notify_lab_waitlist_on_release()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_waitlist public.lab_reservation_waitlist;
  v_notification_id text;
  v_interval_released boolean;
BEGIN
  IF OLD.status NOT IN ('ativa', 'pendente') THEN
    RETURN NEW;
  END IF;

  v_interval_released :=
    NEW.status IN ('cancelada', 'rejeitada')
    OR NEW.data IS DISTINCT FROM OLD.data
    OR NEW.horario_inicio IS DISTINCT FROM OLD.horario_inicio
    OR NEW.horario_fim IS DISTINCT FROM OLD.horario_fim
    OR NEW.labs IS DISTINCT FROM OLD.labs;

  IF NOT v_interval_released THEN
    RETURN NEW;
  END IF;

  FOR v_waitlist IN
    SELECT *
    FROM public.lab_reservation_waitlist w
    WHERE w.workspace_id = OLD.workspace_id
      AND w.data = OLD.data
      AND w.status = 'aguardando'
      AND w.labs && OLD.labs
      AND w.horario_inicio < OLD.horario_fim
      AND w.horario_fim > OLD.horario_inicio
      AND NOT EXISTS (
        SELECT 1
        FROM public.lab_reservations other_reservation
        WHERE other_reservation.workspace_id = w.workspace_id
          AND other_reservation.data = w.data
          AND other_reservation.status IN ('ativa', 'pendente')
          AND other_reservation.id <> NEW.id
          AND other_reservation.labs && w.labs
          AND other_reservation.horario_inicio < w.horario_fim
          AND other_reservation.horario_fim > w.horario_inicio
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.lab_reservation_blocks block
        WHERE block.workspace_id = w.workspace_id
          AND block.status = 'ativa'
          AND w.data BETWEEN block.starts_on AND COALESCE(block.repeat_until, block.ends_on)
          AND (cardinality(block.repeat_days) = 0
            OR extract(dow FROM w.data)::smallint = ANY(block.repeat_days))
          AND block.labs && w.labs
          AND block.horario_inicio < w.horario_fim
          AND block.horario_fim > w.horario_inicio
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.lab_reservation_requests public_request
        WHERE public_request.workspace_id = w.workspace_id
          AND public_request.data = w.data
          AND public_request.status = 'pendente'
          AND public_request.labs && w.labs
          AND public_request.horario_inicio < w.horario_fim
          AND public_request.horario_fim > w.horario_inicio
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.lab_reservation_maintenance_requests maintenance
        WHERE maintenance.workspace_id = w.workspace_id
          AND maintenance.status IN ('pendente', 'aprovada')
          AND w.data BETWEEN maintenance.starts_on AND COALESCE(maintenance.repeat_until, maintenance.ends_on)
          AND (cardinality(maintenance.repeat_days) = 0
            OR extract(dow FROM w.data)::smallint = ANY(maintenance.repeat_days))
          AND maintenance.labs && w.labs
          AND maintenance.horario_inicio < w.horario_fim
          AND maintenance.horario_fim > w.horario_inicio
      )
    FOR UPDATE
  LOOP
    v_notification_id := 'lab-waitlist:' || v_waitlist.id::text || ':' || NEW.id::text;
    PERFORM public.notification_create_with_outbox(
      jsonb_build_object(
        'id', v_notification_id,
        'workspace_id', OLD.workspace_id,
        'title', 'Horário disponível no ReservaLab',
        'body', 'Um horário da sua lista de espera foi liberado. Consulte a agenda para solicitar a reserva.',
        'type', 'system',
        'severity', 'info',
        'module', 'reservelab',
        'audience', 'user',
        'target_user_id', v_waitlist.created_by,
        'target_super_admin', false,
        'action_url', '/reservelab?date=' || v_waitlist.data::text
      ),
      jsonb_build_object(
        'title', 'Horário disponível no ReservaLab',
        'body', 'Um horário da sua lista de espera foi liberado. Consulte a agenda para solicitar a reserva.',
        'module', 'reservelab',
        'context', 'lab-waitlist-available',
        'workspace_id', OLD.workspace_id,
        'target_user_id', v_waitlist.created_by,
        'min_level', 'lab',
        'waitlist_id', v_waitlist.id,
        'action_url', '/reservelab?date=' || v_waitlist.data::text
      )
    );
    UPDATE public.lab_reservation_waitlist
    SET status = 'notificada', notified_at = clock_timestamp()
    WHERE id = v_waitlist.id;
  END LOOP;

  RETURN NEW;
END;
$$;

REVOKE ALL PRIVILEGES ON FUNCTION public.notify_lab_waitlist_on_release() FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON FUNCTION public.notify_lab_waitlist_on_release() TO service_role;


-- A recusa de pedido público também pode liberar um horário aguardado.
CREATE OR REPLACE FUNCTION public.notify_lab_waitlist_after_public_request_rejection()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_waitlist public.lab_reservation_waitlist;
  v_notification_id text;
BEGIN
  IF NEW.status <> 'recusada' OR OLD.status <> 'pendente' THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.workspace_id::text, 0));

  FOR v_waitlist IN
    SELECT w.*
    FROM public.lab_reservation_waitlist w
    WHERE w.workspace_id = NEW.workspace_id
      AND w.status = 'aguardando'
      AND w.data = NEW.data
      AND w.labs && NEW.labs
      AND w.horario_inicio < NEW.horario_fim
      AND w.horario_fim > NEW.horario_inicio
      AND NOT EXISTS (
        SELECT 1 FROM public.lab_reservations r
        WHERE r.workspace_id = w.workspace_id AND r.status IN ('ativa', 'pendente')
          AND r.data = w.data AND r.labs && w.labs
          AND r.horario_inicio < w.horario_fim AND r.horario_fim > w.horario_inicio
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.lab_reservation_requests q
        WHERE q.id <> NEW.id AND q.workspace_id = w.workspace_id
          AND q.status = 'pendente' AND q.data = w.data AND q.labs && w.labs
          AND q.horario_inicio < w.horario_fim AND q.horario_fim > w.horario_inicio
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.lab_reservation_blocks b
        WHERE b.workspace_id = w.workspace_id AND b.status = 'ativa'
          AND w.data BETWEEN b.starts_on AND COALESCE(b.repeat_until, b.ends_on)
          AND (cardinality(b.repeat_days) = 0 OR extract(dow FROM w.data)::smallint = ANY(b.repeat_days))
          AND b.labs && w.labs
          AND b.horario_inicio < w.horario_fim AND b.horario_fim > w.horario_inicio
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.lab_reservation_maintenance_requests m
        WHERE m.workspace_id = w.workspace_id AND m.status IN ('pendente', 'aprovada')
          AND w.data BETWEEN m.starts_on AND COALESCE(m.repeat_until, m.ends_on)
          AND (cardinality(m.repeat_days) = 0 OR extract(dow FROM w.data)::smallint = ANY(m.repeat_days))
          AND m.labs && w.labs
          AND m.horario_inicio < w.horario_fim AND m.horario_fim > w.horario_inicio
      )
    ORDER BY w.created_at
    FOR UPDATE
  LOOP
    v_notification_id := 'lab-waitlist-public-rejected:' || v_waitlist.id::text || ':' || NEW.id::text;
    PERFORM public.notification_create_with_outbox(
      jsonb_build_object(
        'id', v_notification_id,
        'workspace_id', NEW.workspace_id,
        'title', 'Horário disponível no ReservaLab',
        'body', 'Um horário da sua lista de espera foi liberado. Consulte a agenda para solicitar a reserva.',
        'type', 'system',
        'severity', 'info',
        'module', 'reservelab',
        'audience', 'user',
        'target_user_id', v_waitlist.created_by,
        'target_super_admin', false,
        'action_url', '/reservalab?date=' || v_waitlist.data::text
      ),
      jsonb_build_object(
        'title', 'Horário disponível no ReservaLab',
        'body', 'Um horário da sua lista de espera foi liberado. Consulte a agenda para solicitar a reserva.',
        'module', 'reservelab',
        'context', 'lab-waitlist-available',
        'workspace_id', NEW.workspace_id,
        'target_user_id', v_waitlist.created_by,
        'min_level', 'lab',
        'waitlist_id', v_waitlist.id,
        'action_url', '/reservalab?date=' || v_waitlist.data::text
      )
    );
    UPDATE public.lab_reservation_waitlist
    SET status = 'notificada', notified_at = clock_timestamp()
    WHERE id = v_waitlist.id AND status = 'aguardando';
  END LOOP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_lab_waitlist_after_public_request_rejection
  ON public.lab_reservation_requests;
CREATE TRIGGER trg_lab_waitlist_after_public_request_rejection
  AFTER UPDATE OF status ON public.lab_reservation_requests
  FOR EACH ROW EXECUTE FUNCTION public.notify_lab_waitlist_after_public_request_rejection();

REVOKE ALL ON FUNCTION public.notify_lab_waitlist_after_public_request_rejection() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notify_lab_waitlist_after_public_request_rejection() TO service_role;

COMMIT;
