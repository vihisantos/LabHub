-- 151: não notificar lista de espera como horário livre enquanto existe pedido de manutenção.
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
        'module', 'reservalab',
        'audience', 'user',
        'target_user_id', v_waitlist.created_by,
        'target_super_admin', false,
        'action_url', '/reservalab?date=' || v_waitlist.data::text
      ),
      jsonb_build_object(
        'title', 'Horário disponível no ReservaLab',
        'body', 'Um horário da sua lista de espera foi liberado. Consulte a agenda para solicitar a reserva.',
        'module', 'reservalab',
        'context', 'lab-waitlist-available',
        'workspace_id', OLD.workspace_id,
        'target_user_id', v_waitlist.created_by,
        'min_level', 'lab',
        'waitlist_id', v_waitlist.id,
        'action_url', '/reservalab?date=' || v_waitlist.data::text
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

COMMIT;
