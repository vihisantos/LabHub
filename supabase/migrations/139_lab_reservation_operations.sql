-- 139: recorrência, bloqueios de manutenção e lista de espera do ReservaLab.
-- Todas as operações são isoladas por workspace e protegidas por RLS/RPC.

BEGIN;

ALTER TABLE public.lab_reservations
  ADD COLUMN IF NOT EXISTS recurrence_group_id uuid,
  ADD COLUMN IF NOT EXISTS recurrence_rule jsonb,
  ADD COLUMN IF NOT EXISTS recurrence_until date;

CREATE INDEX IF NOT EXISTS idx_lab_reservations_recurrence_group
  ON public.lab_reservations (workspace_id, recurrence_group_id)
  WHERE recurrence_group_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.lab_reservation_blocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE RESTRICT,
  created_by uuid NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE RESTRICT,
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  repeat_until date,
  repeat_days smallint[] NOT NULL DEFAULT ARRAY[]::smallint[],
  horario_inicio time NOT NULL,
  horario_fim time NOT NULL,
  labs text[] NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  status text NOT NULL DEFAULT 'ativa' CHECK (status IN ('ativa', 'cancelada')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT lab_reservation_blocks_valid_dates CHECK (
    ends_on >= starts_on
    AND (repeat_until IS NULL OR repeat_until >= starts_on)
  ),
  CONSTRAINT lab_reservation_blocks_valid_time CHECK (
    horario_inicio >= time '07:00'
    AND horario_fim <= time '20:00'
    AND horario_fim > horario_inicio
  ),
  CONSTRAINT lab_reservation_blocks_valid_repeat_days CHECK (
    repeat_days <@ ARRAY[0,1,2,3,4,5,6]::smallint[]
    AND cardinality(repeat_days) <= 7
  )
);

CREATE INDEX IF NOT EXISTS idx_lab_reservation_blocks_workspace_dates
  ON public.lab_reservation_blocks (workspace_id, starts_on, ends_on)
  WHERE status = 'ativa';

ALTER TABLE public.lab_reservation_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lab_reservation_blocks FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.lab_reservation_blocks FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.lab_reservation_blocks TO authenticated;
GRANT ALL ON public.lab_reservation_blocks TO service_role;

CREATE POLICY lab_reservation_blocks_select
  ON public.lab_reservation_blocks FOR SELECT TO authenticated
  USING (
    public.reservalab_workspace_enabled(workspace_id)
    AND (public.is_super_admin() OR public.user_belongs_to_workspace(workspace_id))
  );

CREATE POLICY lab_reservation_blocks_insert
  ON public.lab_reservation_blocks FOR INSERT TO authenticated
  WITH CHECK (
    public.reservalab_workspace_enabled(workspace_id)
    AND created_by = auth.uid()
    AND (
      public.is_super_admin()
      OR public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.manage')
    )
  );

CREATE POLICY lab_reservation_blocks_update
  ON public.lab_reservation_blocks FOR UPDATE TO authenticated
  USING (
    public.reservalab_workspace_enabled(workspace_id)
    AND (
      public.is_super_admin()
      OR public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.manage')
    )
  )
  WITH CHECK (
    public.reservalab_workspace_enabled(workspace_id)
    AND (
      public.is_super_admin()
      OR public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.manage')
    )
  );

CREATE OR REPLACE FUNCTION public.guard_lab_reservation_block()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_lab_count integer;
  v_lab text;
  v_lab_number integer;
  v_end_date date;
BEGIN
  SELECT w.lab_count INTO v_lab_count
  FROM public.workspaces w
  WHERE w.id = NEW.workspace_id
  FOR SHARE;

  IF v_lab_count IS NULL THEN
    RAISE EXCEPTION 'lab_reservation_workspace_not_found' USING ERRCODE = '23503';
  END IF;

  IF NEW.labs IS NULL OR cardinality(NEW.labs) < 1
     OR cardinality(NEW.labs) <> (
       SELECT count(DISTINCT item.lab_id) FROM unnest(NEW.labs) AS item(lab_id)
     ) THEN
    RAISE EXCEPTION 'lab_reservation_invalid_block_labs' USING ERRCODE = '23514';
  END IF;

  IF cardinality(NEW.repeat_days) <> (
    SELECT count(DISTINCT day_value)
    FROM unnest(NEW.repeat_days) AS days(day_value)
  ) THEN
    RAISE EXCEPTION 'lab_reservation_block_repeat_days_duplicated' USING ERRCODE = '23514';
  END IF;

  FOREACH v_lab IN ARRAY NEW.labs LOOP
    IF v_lab IS NULL OR v_lab !~ '^LAB[0-9]{2}$' THEN
      RAISE EXCEPTION 'lab_reservation_invalid_block_lab_id' USING ERRCODE = '23514';
    END IF;
    v_lab_number := substring(v_lab FROM 4)::integer;
    IF v_lab_number < 1 OR v_lab_number > v_lab_count THEN
      RAISE EXCEPTION 'lab_reservation_block_lab_not_configured' USING ERRCODE = '23514';
    END IF;
  END LOOP;

  v_end_date := COALESCE(NEW.repeat_until, NEW.ends_on);
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.workspace_id::text, 0));
  IF NEW.status = 'ativa' AND EXISTS (
    SELECT 1
    FROM public.lab_reservations r
    WHERE r.workspace_id = NEW.workspace_id
      AND r.status IN ('ativa', 'pendente')
      AND r.data BETWEEN NEW.starts_on AND v_end_date
      AND (cardinality(NEW.repeat_days) = 0
        OR extract(dow FROM r.data)::smallint = ANY(NEW.repeat_days))
      AND r.labs && NEW.labs
      AND r.horario_inicio < NEW.horario_fim
      AND r.horario_fim > NEW.horario_inicio
  ) THEN
    RAISE EXCEPTION 'lab_reservation_block_conflicts_with_reservations'
      USING ERRCODE = 'P0001';
  END IF;

  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

REVOKE ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_block() FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_block() TO service_role;

CREATE TRIGGER trg_guard_lab_reservation_block
  BEFORE INSERT OR UPDATE ON public.lab_reservation_blocks
  FOR EACH ROW EXECUTE FUNCTION public.guard_lab_reservation_block();

-- O bloqueio também é verificado no caminho de criação/edição de reservas.
CREATE OR REPLACE FUNCTION public.guard_lab_reservation_conflict()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.status NOT IN ('ativa', 'pendente') THEN
    RAISE EXCEPTION 'lab_reservation_initial_status_must_be_active_or_pending'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.data < (timezone('America/Sao_Paulo', now()))::date THEN
    IF TG_OP = 'INSERT' OR NEW.data IS DISTINCT FROM OLD.data THEN
      RAISE EXCEPTION 'lab_reservation_date_in_past' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.data = (timezone('America/Sao_Paulo', now()))::date
     AND NEW.horario_inicio <= (timezone('America/Sao_Paulo', now()))::time THEN
    IF TG_OP = 'INSERT' OR NEW.data IS DISTINCT FROM OLD.data
       OR NEW.horario_inicio IS DISTINCT FROM OLD.horario_inicio THEN
      RAISE EXCEPTION 'lab_reservation_start_in_past' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND (
    NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
    OR NEW.created_by IS DISTINCT FROM OLD.created_by
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  ) THEN
    RAISE EXCEPTION 'lab_reservation_audit_fields_are_immutable' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.workspace_id::text, 0));

  IF NEW.status IN ('ativa', 'pendente') AND EXISTS (
    SELECT 1
    FROM public.lab_reservations existing
    WHERE existing.workspace_id = NEW.workspace_id
      AND existing.data = NEW.data
      AND existing.status IN ('ativa', 'pendente')
      AND existing.id <> NEW.id
      AND existing.labs && NEW.labs
      AND existing.horario_inicio < NEW.horario_fim
      AND existing.horario_fim > NEW.horario_inicio
  ) THEN
    RAISE EXCEPTION 'lab_reservation_conflict'
      USING ERRCODE = 'P0001',
            DETAIL = 'Um dos laboratórios selecionados já possui solicitação ou reserva nesse intervalo.';
  END IF;

  IF NEW.status IN ('ativa', 'pendente') AND EXISTS (
    SELECT 1
    FROM public.lab_reservation_blocks b
    WHERE b.workspace_id = NEW.workspace_id
      AND b.status = 'ativa'
      AND NEW.data BETWEEN b.starts_on AND COALESCE(b.repeat_until, b.ends_on)
      AND (cardinality(b.repeat_days) = 0
        OR extract(dow FROM NEW.data)::smallint = ANY(b.repeat_days))
      AND b.labs && NEW.labs
      AND b.horario_inicio < NEW.horario_fim
      AND b.horario_fim > NEW.horario_inicio
  ) THEN
    RAISE EXCEPTION 'lab_reservation_maintenance_block'
      USING ERRCODE = 'P0001',
            DETAIL = 'O laboratório está bloqueado para manutenção nesse período.';
  END IF;

  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

REVOKE ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_conflict() FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_conflict() FROM anon;
REVOKE ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_conflict() FROM authenticated;
GRANT ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_conflict() TO service_role;

CREATE TABLE IF NOT EXISTS public.lab_reservation_waitlist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE RESTRICT,
  created_by uuid NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE RESTRICT,
  data date NOT NULL,
  horario_inicio time NOT NULL,
  horario_fim time NOT NULL,
  labs text[] NOT NULL,
  status text NOT NULL DEFAULT 'aguardando'
    CHECK (status IN ('aguardando', 'notificada', 'cancelada')),
  notified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT lab_reservation_waitlist_valid_interval CHECK (
    horario_inicio >= time '07:00'
    AND horario_fim <= time '20:00'
    AND horario_fim > horario_inicio
  )
);

CREATE INDEX IF NOT EXISTS idx_lab_reservation_waitlist_match
  ON public.lab_reservation_waitlist (workspace_id, data, status)
  WHERE status = 'aguardando';

ALTER TABLE public.lab_reservation_waitlist ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lab_reservation_waitlist FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.lab_reservation_waitlist FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.lab_reservation_waitlist TO authenticated;
GRANT ALL ON public.lab_reservation_waitlist TO service_role;

CREATE POLICY lab_reservation_waitlist_select
  ON public.lab_reservation_waitlist FOR SELECT TO authenticated
  USING (
    created_by = auth.uid()
    OR public.is_super_admin()
    OR public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.manage')
  );

CREATE POLICY lab_reservation_waitlist_insert
  ON public.lab_reservation_waitlist FOR INSERT TO authenticated
  WITH CHECK (
    public.reservalab_workspace_enabled(workspace_id)
    AND created_by = auth.uid()
    AND status = 'aguardando'
    AND (
      public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.reserve')
      OR public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.manage')
    )
  );

CREATE OR REPLACE FUNCTION public.guard_lab_reservation_waitlist()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $
DECLARE
  v_lab_count integer;
  v_lab text;
  v_lab_number integer;
BEGIN
  SELECT w.lab_count INTO v_lab_count
  FROM public.workspaces w
  WHERE w.id = NEW.workspace_id
  FOR SHARE;
  IF v_lab_count IS NULL THEN
    RAISE EXCEPTION 'lab_reservation_workspace_not_found' USING ERRCODE = '23503';
  END IF;
  IF NEW.labs IS NULL OR cardinality(NEW.labs) < 1
     OR cardinality(NEW.labs) <> (
       SELECT count(DISTINCT lab_id) FROM unnest(NEW.labs) AS lab_id
     ) THEN
    RAISE EXCEPTION 'lab_waitlist_invalid_labs' USING ERRCODE = '23514';
  END IF;
  FOREACH v_lab IN ARRAY NEW.labs LOOP
    IF v_lab IS NULL OR v_lab !~ '^LAB[0-9]{2}(p_waitlist_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_owner uuid := auth.uid();
  v_updated integer;
BEGIN
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'lab_waitlist_auth_required' USING ERRCODE = '42501';
  END IF;
  UPDATE public.lab_reservation_waitlist
  SET status = 'cancelada'
  WHERE id = p_waitlist_id
    AND created_by = v_owner
    AND status = 'aguardando';
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated = 1;
END;
$$;

REVOKE ALL PRIVILEGES ON FUNCTION public.cancel_lab_waitlist_entry(uuid) FROM PUBLIC, anon;
GRANT ALL PRIVILEGES ON FUNCTION public.cancel_lab_waitlist_entry(uuid) TO authenticated, service_role;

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
        'audience', 'workspace',
        'target_user_id', v_waitlist.created_by,
        'target_super_admin', false,
        'action_url', '/reservalab'
      ),
      jsonb_build_object(
        'title', 'Horário disponível no ReservaLab',
        'body', 'Um horário da sua lista de espera foi liberado. Consulte a agenda para solicitar a reserva.',
        'module', 'reservalab',
        'context', 'lab-waitlist-available',
        'workspace_id', OLD.workspace_id,
        'target_user_id', v_waitlist.created_by,
        'action_url', '/reservalab'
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

CREATE TRIGGER trg_notify_lab_waitlist_on_release
  AFTER UPDATE OF status, data, horario_inicio, horario_fim, labs ON public.lab_reservations
  FOR EACH ROW EXECUTE FUNCTION public.notify_lab_waitlist_on_release();

CREATE OR REPLACE FUNCTION public.notify_lab_waitlist_on_block_release()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_waitlist public.lab_reservation_waitlist;
  v_notification_id text;
BEGIN
  IF OLD.status <> 'ativa' OR NEW.status <> 'cancelada' THEN
    RETURN NEW;
  END IF;

  FOR v_waitlist IN
    SELECT *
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
        WHERE r.workspace_id = w.workspace_id
          AND r.data = w.data
          AND r.status IN ('ativa', 'pendente')
          AND r.labs && w.labs
          AND r.horario_inicio < w.horario_fim
          AND r.horario_fim > w.horario_inicio
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.lab_reservation_blocks b
        WHERE b.workspace_id = w.workspace_id
          AND b.id <> NEW.id
          AND b.status = 'ativa'
          AND w.data BETWEEN b.starts_on AND COALESCE(b.repeat_until, b.ends_on)
          AND (cardinality(b.repeat_days) = 0
            OR extract(dow FROM w.data)::smallint = ANY(b.repeat_days))
          AND b.labs && w.labs
          AND b.horario_inicio < w.horario_fim
          AND b.horario_fim > w.horario_inicio
      )
    FOR UPDATE
  LOOP
    v_notification_id := 'lab-waitlist-block:' || v_waitlist.id::text || ':' || NEW.id::text;
    PERFORM public.notification_create_with_outbox(
      jsonb_build_object(
        'id', v_notification_id,
        'workspace_id', NEW.workspace_id,
        'title', 'Horário liberado após manutenção',
        'body', 'Um horário da sua lista de espera foi liberado após o cancelamento do bloqueio. Consulte a agenda.',
        'type', 'system',
        'severity', 'info',
        'module', 'reservalab',
        'audience', 'workspace',
        'target_user_id', v_waitlist.created_by,
        'target_super_admin', false,
        'action_url', '/reservalab'
      ),
      jsonb_build_object(
        'title', 'Horário liberado após manutenção',
        'body', 'Um horário da sua lista de espera foi liberado após o cancelamento do bloqueio. Consulte a agenda.',
        'module', 'reservalab',
        'context', 'lab-waitlist-available',
        'workspace_id', NEW.workspace_id,
        'target_user_id', v_waitlist.created_by,
        'action_url', '/reservalab'
      )
    );
    UPDATE public.lab_reservation_waitlist
    SET status = 'notificada', notified_at = clock_timestamp()
    WHERE id = v_waitlist.id;
  END LOOP;

  RETURN NEW;
END;
$$;

REVOKE ALL PRIVILEGES ON FUNCTION public.notify_lab_waitlist_on_block_release() FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON FUNCTION public.notify_lab_waitlist_on_block_release() TO service_role;

CREATE TRIGGER trg_notify_lab_waitlist_on_block_release
  AFTER UPDATE OF status ON public.lab_reservation_blocks
  FOR EACH ROW EXECUTE FUNCTION public.notify_lab_waitlist_on_block_release();

-- RPC de série: todas as ocorrências são criadas na mesma transação.
CREATE OR REPLACE FUNCTION public.create_lab_reservation_series(
  p_workspace_id uuid,
  p_items jsonb,
  p_recurrence_rule jsonb DEFAULT NULL
)
RETURNS SETOF public.lab_reservations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item jsonb;
  v_row public.lab_reservations;
  v_group_id uuid := gen_random_uuid();
  v_status text;
  v_created_by uuid := auth.uid();
  v_until date;
BEGIN
  IF v_created_by IS NULL THEN
    RAISE EXCEPTION 'lab_reservation_auth_required' USING ERRCODE = '42501';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array'
     OR jsonb_array_length(p_items) < 2 OR jsonb_array_length(p_items) > 52 THEN
    RAISE EXCEPTION 'lab_reservation_series_invalid_size' USING ERRCODE = '22023';
  END IF;
  IF p_recurrence_rule IS NULL OR jsonb_typeof(p_recurrence_rule) <> 'object'
     OR p_recurrence_rule->>'frequency' <> 'weekly'
     OR COALESCE(p_recurrence_rule->>'interval', '') NOT IN ('1', '2')
     OR NULLIF(p_recurrence_rule->>'until', '') IS NULL THEN
    RAISE EXCEPTION 'lab_reservation_series_invalid_rule' USING ERRCODE = '22023';
  END IF;
  IF NOT public.reservalab_workspace_enabled(p_workspace_id) THEN
    RAISE EXCEPTION 'lab_reservation_workspace_forbidden' USING ERRCODE = '42501';
  END IF;
  IF NOT (
    public.is_super_admin()
    OR public.user_can_manage_lab_reservations(p_workspace_id, 'reservelab.lab.reserve')
    OR public.user_can_manage_lab_reservations(p_workspace_id, 'reservelab.lab.manage')
  ) THEN
    RAISE EXCEPTION 'lab_reservation_reserve_forbidden' USING ERRCODE = '42501';
  END IF;

  v_status := CASE
    WHEN public.is_super_admin()
      OR public.user_can_manage_lab_reservations(p_workspace_id, 'reservelab.lab.manage')
      THEN 'ativa'
    ELSE 'pendente'
  END;
  v_until := NULLIF(p_recurrence_rule->>'until', '')::date;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    IF (v_item->>'data')::date > v_until THEN
      RAISE EXCEPTION 'lab_reservation_series_occurrence_after_until' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.lab_reservations (
      workspace_id, created_by, professor, assunto, finalidade, observacoes,
      alunos, data, horario_inicio, horario_fim, labs, status,
      recurrence_group_id, recurrence_rule, recurrence_until
    ) VALUES (
      p_workspace_id, v_created_by,
      v_item->>'professor',
      v_item->>'assunto',
      v_item->>'finalidade',
      COALESCE(v_item->>'observacoes', ''),
      NULLIF(v_item->>'alunos', '')::integer,
      (v_item->>'data')::date,
      (v_item->>'horario_inicio')::time,
      (v_item->>'horario_fim')::time,
      ARRAY(SELECT jsonb_array_elements_text(v_item->'labs')),
      v_status,
      v_group_id,
      p_recurrence_rule,
      v_until
    )
    RETURNING * INTO v_row;
    RETURN NEXT v_row;
  END LOOP;
  RETURN;
END;
$$;

REVOKE ALL PRIVILEGES ON FUNCTION public.create_lab_reservation_series(uuid, jsonb, jsonb) FROM PUBLIC, anon;
GRANT ALL PRIVILEGES ON FUNCTION public.create_lab_reservation_series(uuid, jsonb, jsonb) TO authenticated, service_role;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public'
      AND tablename = 'lab_reservation_blocks'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.lab_reservation_blocks;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public'
      AND tablename = 'lab_reservation_waitlist'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.lab_reservation_waitlist;
  END IF;
END
$$;

COMMENT ON TABLE public.lab_reservation_blocks IS
  'Bloqueios de manutenção por laboratório, intervalo, dias recorrentes e workspace.';
COMMENT ON TABLE public.lab_reservation_waitlist IS
  'Lista de espera por horário/laboratório; notifica o solicitante quando o intervalo é liberado.';

COMMIT;
 THEN
      RAISE EXCEPTION 'lab_waitlist_invalid_lab_id' USING ERRCODE = '23514';
    END IF;
    v_lab_number := substring(v_lab FROM 4)::integer;
    IF v_lab_number < 1 OR v_lab_number > v_lab_count THEN
      RAISE EXCEPTION 'lab_waitlist_lab_not_configured' USING ERRCODE = '23514';
    END IF;
  END LOOP;
  IF NEW.data < (timezone('America/Sao_Paulo', now()))::date
     OR (NEW.data = (timezone('America/Sao_Paulo', now()))::date
       AND NEW.horario_inicio <= (timezone('America/Sao_Paulo', now()))::time) THEN
    RAISE EXCEPTION 'lab_waitlist_time_in_past' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.lab_reservations r
    WHERE r.workspace_id = NEW.workspace_id
      AND r.data = NEW.data
      AND r.status IN ('ativa', 'pendente')
      AND r.labs && NEW.labs
      AND r.horario_inicio < NEW.horario_fim
      AND r.horario_fim > NEW.horario_inicio
  ) AND NOT EXISTS (
    SELECT 1 FROM public.lab_reservation_blocks b
    WHERE b.workspace_id = NEW.workspace_id
      AND b.status = 'ativa'
      AND NEW.data BETWEEN b.starts_on AND COALESCE(b.repeat_until, b.ends_on)
      AND (cardinality(b.repeat_days) = 0
        OR extract(dow FROM NEW.data)::smallint = ANY(b.repeat_days))
      AND b.labs && NEW.labs
      AND b.horario_inicio < NEW.horario_fim
      AND b.horario_fim > NEW.horario_inicio
  ) THEN
    RAISE EXCEPTION 'lab_waitlist_slot_is_available' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$;

REVOKE ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_waitlist() FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_waitlist() TO service_role;

CREATE TRIGGER trg_guard_lab_reservation_waitlist
  BEFORE INSERT ON public.lab_reservation_waitlist
  FOR EACH ROW EXECUTE FUNCTION public.guard_lab_reservation_waitlist();

CREATE OR REPLACE FUNCTION public.cancel_lab_waitlist_entry(p_waitlist_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_owner uuid := auth.uid();
  v_updated integer;
BEGIN
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'lab_waitlist_auth_required' USING ERRCODE = '42501';
  END IF;
  UPDATE public.lab_reservation_waitlist
  SET status = 'cancelada'
  WHERE id = p_waitlist_id
    AND created_by = v_owner
    AND status = 'aguardando';
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated = 1;
END;
$$;

REVOKE ALL PRIVILEGES ON FUNCTION public.cancel_lab_waitlist_entry(uuid) FROM PUBLIC, anon;
GRANT ALL PRIVILEGES ON FUNCTION public.cancel_lab_waitlist_entry(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.notify_lab_waitlist_on_release()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_waitlist public.lab_reservation_waitlist;
  v_notification_id text;
BEGIN
  IF OLD.status NOT IN ('ativa', 'pendente')
     OR NEW.status NOT IN ('cancelada', 'rejeitada') THEN
    RETURN NEW;
  END IF;

  FOR v_waitlist IN
    SELECT *
    FROM public.lab_reservation_waitlist w
    WHERE w.workspace_id = NEW.workspace_id
      AND w.data = NEW.data
      AND w.status = 'aguardando'
      AND w.labs && NEW.labs
      AND w.horario_inicio < NEW.horario_fim
      AND w.horario_fim > NEW.horario_inicio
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
    FOR UPDATE
  LOOP
    v_notification_id := 'lab-waitlist:' || v_waitlist.id::text || ':' || NEW.id::text;
    PERFORM public.notification_create_with_outbox(
      jsonb_build_object(
        'id', v_notification_id,
        'workspace_id', NEW.workspace_id,
        'title', 'Horário disponível no ReservaLab',
        'body', 'Um horário da sua lista de espera foi liberado. Consulte a agenda para solicitar a reserva.',
        'type', 'system',
        'severity', 'info',
        'module', 'reservalab',
        'audience', 'workspace',
        'target_user_id', v_waitlist.created_by,
        'target_super_admin', false,
        'action_url', '/reservalab'
      ),
      jsonb_build_object(
        'title', 'Horário disponível no ReservaLab',
        'body', 'Um horário da sua lista de espera foi liberado. Consulte a agenda para solicitar a reserva.',
        'module', 'reservalab',
        'context', 'lab-waitlist-available',
        'workspace_id', NEW.workspace_id,
        'target_user_id', v_waitlist.created_by,
        'action_url', '/reservalab'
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

CREATE TRIGGER trg_notify_lab_waitlist_on_release
  AFTER UPDATE OF status ON public.lab_reservations
  FOR EACH ROW EXECUTE FUNCTION public.notify_lab_waitlist_on_release();

-- RPC de série: todas as ocorrências são criadas na mesma transação.
CREATE OR REPLACE FUNCTION public.create_lab_reservation_series(
  p_workspace_id uuid,
  p_items jsonb,
  p_recurrence_rule jsonb DEFAULT NULL
)
RETURNS SETOF public.lab_reservations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item jsonb;
  v_row public.lab_reservations;
  v_group_id uuid := gen_random_uuid();
  v_status text;
  v_created_by uuid := auth.uid();
  v_until date;
BEGIN
  IF v_created_by IS NULL THEN
    RAISE EXCEPTION 'lab_reservation_auth_required' USING ERRCODE = '42501';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array'
     OR jsonb_array_length(p_items) < 1 OR jsonb_array_length(p_items) > 52 THEN
    RAISE EXCEPTION 'lab_reservation_series_invalid_size' USING ERRCODE = '22023';
  END IF;
  IF NOT public.reservalab_workspace_enabled(p_workspace_id) THEN
    RAISE EXCEPTION 'lab_reservation_workspace_forbidden' USING ERRCODE = '42501';
  END IF;
  IF NOT (
    public.is_super_admin()
    OR public.user_can_manage_lab_reservations(p_workspace_id, 'reservelab.lab.reserve')
    OR public.user_can_manage_lab_reservations(p_workspace_id, 'reservelab.lab.manage')
  ) THEN
    RAISE EXCEPTION 'lab_reservation_reserve_forbidden' USING ERRCODE = '42501';
  END IF;

  v_status := CASE
    WHEN public.is_super_admin()
      OR public.user_can_manage_lab_reservations(p_workspace_id, 'reservelab.lab.manage')
      THEN 'ativa'
    ELSE 'pendente'
  END;
  v_until := NULLIF(p_recurrence_rule->>'until', '')::date;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    INSERT INTO public.lab_reservations (
      workspace_id, created_by, professor, assunto, finalidade, observacoes,
      alunos, data, horario_inicio, horario_fim, labs, status,
      recurrence_group_id, recurrence_rule, recurrence_until
    ) VALUES (
      p_workspace_id, v_created_by,
      v_item->>'professor',
      v_item->>'assunto',
      v_item->>'finalidade',
      COALESCE(v_item->>'observacoes', ''),
      NULLIF(v_item->>'alunos', '')::integer,
      (v_item->>'data')::date,
      (v_item->>'horario_inicio')::time,
      (v_item->>'horario_fim')::time,
      ARRAY(SELECT jsonb_array_elements_text(v_item->'labs')),
      v_status,
      v_group_id,
      p_recurrence_rule,
      v_until
    )
    RETURNING * INTO v_row;
    RETURN NEXT v_row;
  END LOOP;
  RETURN;
END;
$$;

REVOKE ALL PRIVILEGES ON FUNCTION public.create_lab_reservation_series(uuid, jsonb, jsonb) FROM PUBLIC, anon;
GRANT ALL PRIVILEGES ON FUNCTION public.create_lab_reservation_series(uuid, jsonb, jsonb) TO authenticated, service_role;

COMMENT ON TABLE public.lab_reservation_blocks IS
  'Bloqueios de manutenção por laboratório, intervalo, dias recorrentes e workspace.';
COMMENT ON TABLE public.lab_reservation_waitlist IS
  'Lista de espera por horário/laboratório; notifica o solicitante quando o intervalo é liberado.';

COMMIT;
