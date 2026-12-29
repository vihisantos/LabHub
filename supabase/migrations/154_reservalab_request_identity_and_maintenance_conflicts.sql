-- 154: identidade do solicitante público, conflitos completos de manutenção e recuperação da lista de espera.
BEGIN;

-- Reserva é um registro operacional: nunca pode existir sem responsável.
ALTER TABLE public.lab_reservations
  ALTER COLUMN created_by SET DEFAULT auth.uid(),
  ALTER COLUMN created_by SET NOT NULL;
COMMENT ON COLUMN public.lab_reservations.created_by IS
  'Responsável principal da reserva: solicitante autenticado; em pedido público anônimo, o NSA que aprova assume a responsabilidade.';

ALTER TABLE public.lab_reservation_requests
  ADD COLUMN IF NOT EXISTS requester_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.lab_reservation_requests.requester_user_id IS
  'Conta autenticada que enviou o pedido público, quando existente; nunca é aceita diretamente do corpo do cliente.';

CREATE INDEX IF NOT EXISTS idx_lab_reservation_requests_requester
  ON public.lab_reservation_requests (requester_user_id, created_at DESC)
  WHERE requester_user_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.decide_lab_reservation_request(
  p_request_id uuid,
  p_approve boolean,
  p_rejection_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_request public.lab_reservation_requests;
  v_reservation public.lab_reservations;
  v_actor uuid := auth.uid();
  v_lab_count integer;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'lab_reservation_auth_required' USING ERRCODE = '42501';
  END IF;
  IF p_approve IS NULL THEN
    RAISE EXCEPTION 'lab_reservation_decision_required' USING ERRCODE = '22023';
  END IF;
  IF NOT p_approve AND length(btrim(COALESCE(p_rejection_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'lab_reservation_rejection_reason_required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_request FROM public.lab_reservation_requests
  WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'lab_reservation_request_not_found' USING ERRCODE = 'P0002'; END IF;
  IF NOT public.reservalab_workspace_enabled(v_request.workspace_id)
     OR NOT (public.is_super_admin() OR public.user_can_manage_lab_reservations(v_request.workspace_id, 'reservelab.lab.manage')) THEN
    RAISE EXCEPTION 'lab_reservation_manage_forbidden' USING ERRCODE = '42501';
  END IF;
  IF v_request.status <> 'pendente' THEN
    RAISE EXCEPTION 'lab_reservation_request_not_pending' USING ERRCODE = '55000';
  END IF;

  IF p_approve THEN
    SELECT lab_count INTO v_lab_count FROM public.workspaces WHERE id = v_request.workspace_id;
    IF v_lab_count IS NULL OR EXISTS (
      SELECT 1 FROM unnest(v_request.labs) AS l(lab)
      WHERE l.lab !~ '^LAB[0-9]{2}$' OR substring(l.lab FROM 4)::integer > v_lab_count
    ) THEN
      RAISE EXCEPTION 'lab_reservation_request_invalid_labs' USING ERRCODE = '22023';
    END IF;

    -- A pessoa autenticada que abriu o pedido é a responsável principal.
    -- Em pedidos anônimos, o NSA que aprova assume a responsabilidade.
    INSERT INTO public.lab_reservations (
      workspace_id, created_by, professor, assunto, finalidade, observacoes, alunos,
      data, horario_inicio, horario_fim, labs, status, decided_by, decided_at
    ) VALUES (
      v_request.workspace_id, COALESCE(v_request.requester_user_id, v_actor),
      v_request.professor, v_request.assunto, v_request.finalidade, v_request.observacoes,
      v_request.alunos, v_request.data, v_request.horario_inicio, v_request.horario_fim,
      v_request.labs, 'ativa', v_actor, clock_timestamp()
    ) RETURNING * INTO v_reservation;

    UPDATE public.lab_reservation_requests
    SET status = 'aprovada', decided_by = v_actor, decided_at = clock_timestamp(), reservation_id = v_reservation.id
    WHERE id = p_request_id RETURNING * INTO v_request;
  ELSE
    UPDATE public.lab_reservation_requests
    SET status = 'recusada', rejection_reason = left(btrim(p_rejection_reason), 1000),
        decided_by = v_actor, decided_at = clock_timestamp()
    WHERE id = p_request_id RETURNING * INTO v_request;
  END IF;
  RETURN to_jsonb(v_request) - 'tracking_token_hash';
END;
$$;

CREATE OR REPLACE FUNCTION public.decide_lab_reservation_maintenance_request(
  p_request_id uuid,
  p_approve boolean,
  p_rejection_reason text DEFAULT NULL,
  p_confirm_cancellations boolean DEFAULT false,
  p_confirmed_reservation_ids uuid[] DEFAULT ARRAY[]::uuid[],
  p_notify_professors boolean DEFAULT false
)
RETURNS public.lab_reservation_maintenance_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_request public.lab_reservation_maintenance_requests;
  v_affected uuid[];
  v_affected_public uuid[];
  v_all_affected uuid[];
  v_block public.lab_reservation_blocks;
  v_end_date date;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'lab_maintenance_auth_required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_request
  FROM public.lab_reservation_maintenance_requests
  WHERE id = p_request_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'lab_maintenance_request_not_found' USING ERRCODE = 'P0002'; END IF;
  IF NOT (public.is_super_admin()
    OR public.user_can_manage_lab_reservations(v_request.workspace_id, 'reservelab.lab.manage')) THEN
    RAISE EXCEPTION 'lab_maintenance_decision_forbidden' USING ERRCODE = '42501';
  END IF;
  IF v_request.status <> 'pendente' THEN
    RAISE EXCEPTION 'lab_maintenance_request_already_decided' USING ERRCODE = '55000';
  END IF;

  IF NOT p_approve THEN
    IF length(btrim(COALESCE(p_rejection_reason, ''))) < 3 THEN
      RAISE EXCEPTION 'lab_maintenance_rejection_reason_required' USING ERRCODE = '22023';
    END IF;
    UPDATE public.lab_reservation_maintenance_requests
    SET status = 'recusada', rejection_reason = btrim(p_rejection_reason),
        reviewed_by = auth.uid(), reviewed_at = clock_timestamp(), updated_at = clock_timestamp()
    WHERE id = p_request_id RETURNING * INTO v_request;
    RETURN v_request;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_request.workspace_id::text, 0));
  v_end_date := COALESCE(v_request.repeat_until, v_request.ends_on);

  SELECT COALESCE(array_agg(r.id ORDER BY r.id), ARRAY[]::uuid[])
  INTO v_affected
  FROM public.lab_reservations r
  WHERE r.workspace_id = v_request.workspace_id
    AND r.status IN ('ativa', 'pendente')
    AND r.data BETWEEN v_request.starts_on AND v_end_date
    AND (cardinality(v_request.repeat_days) = 0
      OR extract(dow FROM r.data)::smallint = ANY(v_request.repeat_days))
    AND r.labs && v_request.labs
    AND r.horario_inicio < v_request.horario_fim
    AND r.horario_fim > v_request.horario_inicio;

  SELECT COALESCE(array_agg(q.id ORDER BY q.id), ARRAY[]::uuid[])
  INTO v_affected_public
  FROM public.lab_reservation_requests q
  WHERE q.workspace_id = v_request.workspace_id
    AND q.status = 'pendente'
    AND q.data BETWEEN v_request.starts_on AND v_end_date
    AND (cardinality(v_request.repeat_days) = 0
      OR extract(dow FROM q.data)::smallint = ANY(v_request.repeat_days))
    AND q.labs && v_request.labs
    AND q.horario_inicio < v_request.horario_fim
    AND q.horario_fim > v_request.horario_inicio;

  SELECT COALESCE(array_agg(DISTINCT affected_id ORDER BY affected_id), ARRAY[]::uuid[])
  INTO v_all_affected
  FROM (
    SELECT unnest(v_affected) AS affected_id
    UNION ALL
    SELECT unnest(v_affected_public) AS affected_id
  ) affected;

  IF cardinality(v_all_affected) > 0 AND NOT p_confirm_cancellations THEN
    RAISE EXCEPTION 'maintenance_reservations_confirmation_required'
      USING ERRCODE = 'P0001',
            DETAIL = jsonb_build_object('reservation_ids', v_all_affected)::text;
  END IF;

  IF COALESCE(array(SELECT unnest(COALESCE(p_confirmed_reservation_ids, ARRAY[]::uuid[])) ORDER BY 1), ARRAY[]::uuid[])
     IS DISTINCT FROM v_all_affected THEN
    RAISE EXCEPTION 'maintenance_reservations_changed'
      USING ERRCODE = 'P0001',
            DETAIL = jsonb_build_object('reservation_ids', v_all_affected)::text;
  END IF;

  IF cardinality(v_affected) > 0 THEN
    UPDATE public.lab_reservations
    SET status = CASE WHEN status = 'ativa' THEN 'cancelada' ELSE 'rejeitada' END,
        rejection_reason = 'Encerrada devido à manutenção aprovada: ' || v_request.reason,
        decided_by = auth.uid(), decided_at = clock_timestamp(), updated_at = clock_timestamp()
    WHERE id = ANY(v_affected) AND workspace_id = v_request.workspace_id;
  END IF;

  IF cardinality(v_affected_public) > 0 THEN
    UPDATE public.lab_reservation_requests
    SET status = 'recusada',
        rejection_reason = left('Encerrada devido à manutenção aprovada: ' || v_request.reason, 1000),
        decided_by = auth.uid(), decided_at = clock_timestamp()
    WHERE id = ANY(v_affected_public) AND workspace_id = v_request.workspace_id;
  END IF;

  INSERT INTO public.lab_reservation_blocks (
    workspace_id, created_by, starts_on, ends_on, repeat_until, repeat_days,
    horario_inicio, horario_fim, labs, reason, status
  ) VALUES (
    v_request.workspace_id, auth.uid(), v_request.starts_on, v_request.ends_on,
    v_request.repeat_until, v_request.repeat_days, v_request.horario_inicio,
    v_request.horario_fim, v_request.labs, v_request.reason, 'ativa'
  ) RETURNING * INTO v_block;

  UPDATE public.lab_reservation_maintenance_requests
  SET status = 'aprovada', reviewed_by = auth.uid(), reviewed_at = clock_timestamp(),
      notify_professors = p_notify_professors, affected_reservation_ids = v_all_affected,
      created_block_id = v_block.id, updated_at = clock_timestamp()
  WHERE id = p_request_id RETURNING * INTO v_request;

  RETURN v_request;
END;
$$;

-- Quando uma manutenção é recusada, reavalia as inscrições de espera que ficaram livres.
CREATE OR REPLACE FUNCTION public.notify_lab_waitlist_after_maintenance_rejection()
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
      AND w.data BETWEEN NEW.starts_on AND COALESCE(NEW.repeat_until, NEW.ends_on)
      AND (cardinality(NEW.repeat_days) = 0
        OR extract(dow FROM w.data)::smallint = ANY(NEW.repeat_days))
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
        WHERE q.workspace_id = w.workspace_id AND q.status = 'pendente'
          AND q.data = w.data AND q.labs && w.labs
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
        WHERE m.id <> NEW.id AND m.workspace_id = w.workspace_id
          AND m.status IN ('pendente', 'aprovada')
          AND w.data BETWEEN m.starts_on AND COALESCE(m.repeat_until, m.ends_on)
          AND (cardinality(m.repeat_days) = 0 OR extract(dow FROM w.data)::smallint = ANY(m.repeat_days))
          AND m.labs && w.labs
          AND m.horario_inicio < w.horario_fim AND m.horario_fim > w.horario_inicio
      )
    ORDER BY w.created_at
    FOR UPDATE
  LOOP
    v_notification_id := 'lab-waitlist-maintenance-rejected:' || v_waitlist.id::text || ':' || NEW.id::text;
    PERFORM public.notification_create_with_outbox(
      jsonb_build_object(
        'id', v_notification_id,
        'workspace_id', NEW.workspace_id,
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

DROP TRIGGER IF EXISTS trg_lab_waitlist_after_maintenance_rejection
  ON public.lab_reservation_maintenance_requests;
CREATE TRIGGER trg_lab_waitlist_after_maintenance_rejection
  AFTER UPDATE OF status ON public.lab_reservation_maintenance_requests
  FOR EACH ROW EXECUTE FUNCTION public.notify_lab_waitlist_after_maintenance_rejection();

REVOKE ALL ON FUNCTION public.notify_lab_waitlist_after_maintenance_rejection() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notify_lab_waitlist_after_maintenance_rejection() TO service_role;

COMMIT;
