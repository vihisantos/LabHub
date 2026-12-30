-- 156: restaurar o gatilho de lista de espera após recusa de pedido público.
-- Correção forward-only: não reescreve o histórico da migration 155.
BEGIN;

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
        'action_url', '/reservelab?date=' || v_waitlist.data::text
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
        'action_url', '/reservelab?date=' || v_waitlist.data::text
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
