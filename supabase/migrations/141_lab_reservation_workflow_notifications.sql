-- 141: notificações transacionais para solicitações e decisões do ReservaLab.
-- A notificação in-app e o evento Push entram no outbox na mesma transação.

BEGIN;

CREATE OR REPLACE FUNCTION public.notify_lab_reservation_workflow()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_recipient record;
  v_notification_id text;
  v_title text;
  v_body text;
  v_context text;
  v_status text;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.status = 'pendente' THEN
    FOR v_recipient IN
      SELECT DISTINCT m.profile_id
      FROM public.memberships m
      JOIN public.profiles p ON p.id = m.profile_id
      LEFT JOIN public.membership_overrides mo
        ON mo.membership_id = m.id
       AND mo.action = 'reservelab.lab.manage'
      WHERE m.workspace_id = NEW.workspace_id
        AND m.status = 'active'
        AND p.status = 'active'
        AND CASE
          WHEN mo.effect = 'deny' THEN false
          WHEN mo.effect = 'allow' THEN true
          ELSE EXISTS (
            SELECT 1
            FROM public.role_permissions rp
            WHERE rp.role_id = m.role_id
              AND rp.action = 'reservelab.lab.manage'
              AND rp.scope = 'workspace'
          )
        END
    LOOP
      v_notification_id := 'lab-pending:' || NEW.id::text || ':' || v_recipient.profile_id::text;
      v_title := 'Solicitação de laboratório aguardando aprovação';
      v_body := NEW.professor || ' · ' || NEW.assunto || ' · ' ||
        to_char(NEW.data, 'DD/MM/YYYY') || ' · ' ||
        to_char(NEW.horario_inicio, 'HH24:MI') || '–' ||
        to_char(NEW.horario_fim, 'HH24:MI');

      PERFORM public.notification_create_with_outbox(
        jsonb_build_object(
          'id', v_notification_id,
          'workspace_id', NEW.workspace_id,
          'title', v_title,
          'body', v_body,
          'type', 'approval',
          'severity', 'warning',
          'module', 'reservelab',
          'audience', 'user',
          'target_user_id', v_recipient.profile_id,
          'action_url', '/reservalab'
        ),
        jsonb_build_object(
          'title', v_title,
          'body', v_body,
          'module', 'reservelab',
          'workspace_id', NEW.workspace_id,
          'target_user_id', v_recipient.profile_id,
          'min_level', 'lab',
          'context', 'lab-created',
          'reservation_id', NEW.id,
          'reservation_status', NEW.status,
          'updated_at', NEW.updated_at,
          'action_url', '/reservalab',
          'ttl', 86400
        )
      );
    END LOOP;

  ELSIF TG_OP = 'UPDATE'
    AND OLD.status = 'pendente'
    AND NEW.status IN ('ativa', 'rejeitada') THEN

    v_status := NEW.status;
    IF v_status = 'ativa' THEN
      v_title := 'Sua reserva de laboratório foi aprovada';
      v_body := NEW.assunto || ' · ' || to_char(NEW.data, 'DD/MM/YYYY') ||
        ' · ' || to_char(NEW.horario_inicio, 'HH24:MI') ||
        '–' || to_char(NEW.horario_fim, 'HH24:MI');
    ELSE
      v_title := 'Sua solicitação de laboratório foi rejeitada';
      v_body := NEW.assunto || ' · Motivo: ' || COALESCE(NULLIF(btrim(NEW.rejection_reason), ''), 'Não informado');
    END IF;

    v_notification_id := 'lab-decision:' || NEW.id::text || ':' ||
      v_status || ':' || COALESCE(NEW.decided_at::text, NEW.updated_at::text);

    PERFORM public.notification_create_with_outbox(
      jsonb_build_object(
        'id', v_notification_id,
        'workspace_id', NEW.workspace_id,
        'title', v_title,
        'body', v_body,
        'type', 'approval',
        'severity', CASE WHEN v_status = 'rejeitada' THEN 'warning' ELSE 'info' END,
        'module', 'reservelab',
        'audience', 'user',
        'target_user_id', NEW.created_by,
        'action_url', '/reservalab'
      ),
      jsonb_build_object(
        'title', v_title,
        'body', v_body,
        'module', 'reservelab',
        'workspace_id', NEW.workspace_id,
        'target_user_id', NEW.created_by,
        'min_level', 'lab',
        'context', 'lab-updated',
        'reservation_id', NEW.id,
        'reservation_status', NEW.status,
        'updated_at', NEW.updated_at,
        'action_url', '/reservalab',
        'ttl', 86400
      )
    );
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL PRIVILEGES ON FUNCTION public.notify_lab_reservation_workflow() FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON FUNCTION public.notify_lab_reservation_workflow() TO service_role;

CREATE TRIGGER trg_notify_lab_reservation_workflow
  AFTER INSERT OR UPDATE OF status ON public.lab_reservations
  FOR EACH ROW EXECUTE FUNCTION public.notify_lab_reservation_workflow();

COMMENT ON FUNCTION public.notify_lab_reservation_workflow() IS
  'Cria in-app + Push transacionais para Apoio Acadêmico em solicitações pendentes e para o solicitante após aprovação/rejeição.';

COMMIT;
