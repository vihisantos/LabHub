-- 150: manutenção passa a ser solicitada por técnicos e aprovada pelo Apoio Acadêmico.
-- A aprovação cancela explicitamente os conflitos confirmados e cria o evento de manutenção.
BEGIN;

CREATE TABLE IF NOT EXISTS public.lab_reservation_maintenance_requests (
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
  status text NOT NULL DEFAULT 'pendente'
    CHECK (status IN ('pendente', 'aprovada', 'recusada', 'cancelada')),
  rejection_reason text,
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  notify_professors boolean,
  affected_reservation_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  created_block_id uuid REFERENCES public.lab_reservation_blocks(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT lab_reservation_maintenance_dates CHECK (
    ends_on >= starts_on AND (repeat_until IS NULL OR repeat_until >= starts_on)
  ),
  CONSTRAINT lab_reservation_maintenance_time CHECK (
    horario_inicio >= time '07:00' AND horario_fim <= time '20:00'
    AND horario_fim > horario_inicio
  ),
  CONSTRAINT lab_reservation_maintenance_days CHECK (
    repeat_days <@ ARRAY[0,1,2,3,4,5,6]::smallint[] AND cardinality(repeat_days) <= 7
  ),
  CONSTRAINT lab_reservation_maintenance_labs CHECK (cardinality(labs) BETWEEN 1 AND 20)
);

CREATE INDEX IF NOT EXISTS idx_lab_reservation_maintenance_workspace
  ON public.lab_reservation_maintenance_requests (workspace_id);
CREATE INDEX IF NOT EXISTS idx_lab_reservation_maintenance_reviewed_by
  ON public.lab_reservation_maintenance_requests (reviewed_by);
CREATE INDEX IF NOT EXISTS idx_lab_reservation_maintenance_created_block
  ON public.lab_reservation_maintenance_requests (created_block_id);
CREATE INDEX IF NOT EXISTS idx_lab_reservation_maintenance_queue
  ON public.lab_reservation_maintenance_requests (workspace_id, created_at)
  WHERE status = 'pendente';
CREATE INDEX IF NOT EXISTS idx_lab_reservation_maintenance_creator
  ON public.lab_reservation_maintenance_requests (created_by, created_at DESC);

ALTER TABLE public.lab_reservation_maintenance_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lab_reservation_maintenance_requests FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.lab_reservation_maintenance_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.lab_reservation_maintenance_requests TO authenticated;
GRANT ALL ON public.lab_reservation_maintenance_requests TO service_role;

DROP POLICY IF EXISTS lab_reservation_maintenance_select ON public.lab_reservation_maintenance_requests;
DROP POLICY IF EXISTS lab_reservation_maintenance_insert ON public.lab_reservation_maintenance_requests;

CREATE POLICY lab_reservation_maintenance_select
  ON public.lab_reservation_maintenance_requests FOR SELECT TO authenticated
  USING (
    public.reservalab_workspace_enabled(workspace_id)
    AND (
      created_by = auth.uid()
      OR public.is_super_admin()
      OR public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.manage')
    )
  );

CREATE POLICY lab_reservation_maintenance_insert
  ON public.lab_reservation_maintenance_requests FOR INSERT TO authenticated
  WITH CHECK (
    public.reservalab_workspace_enabled(workspace_id)
    AND created_by = auth.uid()
    AND status = 'pendente'
    AND reviewed_by IS NULL
    AND created_block_id IS NULL
    AND public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.reserve')
  );

CREATE OR REPLACE FUNCTION public.guard_lab_reservation_maintenance_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_lab_count integer;
  v_lab text;
  v_lab_number integer;
BEGIN
  IF auth.uid() IS NULL OR NEW.created_by IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'lab_maintenance_auth_required' USING ERRCODE = '42501';
  END IF;
  IF NOT public.user_can_manage_lab_reservations(NEW.workspace_id, 'reservelab.lab.reserve') THEN
    RAISE EXCEPTION 'lab_maintenance_request_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT lab_count INTO v_lab_count FROM public.workspaces WHERE id = NEW.workspace_id;
  IF v_lab_count IS NULL THEN
    RAISE EXCEPTION 'lab_reservation_workspace_not_found' USING ERRCODE = '23503';
  END IF;
  IF NEW.labs IS NULL OR cardinality(NEW.labs) < 1
     OR cardinality(NEW.labs) <> (SELECT count(DISTINCT lab_id) FROM unnest(NEW.labs) AS item(lab_id)) THEN
    RAISE EXCEPTION 'lab_reservation_invalid_block_labs' USING ERRCODE = '23514';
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
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_lab_reservation_maintenance_request() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_lab_reservation_maintenance_request() TO service_role;

DROP TRIGGER IF EXISTS trg_guard_lab_reservation_maintenance_request
  ON public.lab_reservation_maintenance_requests;
CREATE TRIGGER trg_guard_lab_reservation_maintenance_request
  BEFORE INSERT ON public.lab_reservation_maintenance_requests
  FOR EACH ROW EXECUTE FUNCTION public.guard_lab_reservation_maintenance_request();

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
  IF NOT FOUND THEN
    RAISE EXCEPTION 'lab_maintenance_request_not_found' USING ERRCODE = 'P0002';
  END IF;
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
    WHERE id = p_request_id
    RETURNING * INTO v_request;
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

  IF cardinality(v_affected) > 0 AND NOT p_confirm_cancellations THEN
    RAISE EXCEPTION 'maintenance_reservations_confirmation_required'
      USING ERRCODE = 'P0001',
            DETAIL = jsonb_build_object('reservation_ids', v_affected)::text;
  END IF;

  IF COALESCE(array(SELECT unnest(COALESCE(p_confirmed_reservation_ids, ARRAY[]::uuid[])) ORDER BY 1), ARRAY[]::uuid[])
     IS DISTINCT FROM v_affected THEN
    RAISE EXCEPTION 'maintenance_reservations_changed'
      USING ERRCODE = 'P0001',
            DETAIL = jsonb_build_object('reservation_ids', v_affected)::text;
  END IF;

  IF cardinality(v_affected) > 0 THEN
    UPDATE public.lab_reservations
    SET status = CASE WHEN status = 'ativa' THEN 'cancelada' ELSE 'rejeitada' END,
        rejection_reason = 'Encerrada devido à manutenção aprovada: ' || v_request.reason,
        decided_by = auth.uid(), decided_at = clock_timestamp(), updated_at = clock_timestamp()
    WHERE id = ANY(v_affected)
      AND workspace_id = v_request.workspace_id;
  END IF;

  INSERT INTO public.lab_reservation_blocks (
    workspace_id, created_by, starts_on, ends_on, repeat_until, repeat_days,
    horario_inicio, horario_fim, labs, reason, status
  ) VALUES (
    v_request.workspace_id, auth.uid(), v_request.starts_on, v_request.ends_on,
    v_request.repeat_until, v_request.repeat_days, v_request.horario_inicio,
    v_request.horario_fim, v_request.labs, v_request.reason, 'ativa'
  )
  RETURNING * INTO v_block;

  UPDATE public.lab_reservation_maintenance_requests
  SET status = 'aprovada', reviewed_by = auth.uid(), reviewed_at = clock_timestamp(),
      notify_professors = p_notify_professors, affected_reservation_ids = v_affected,
      created_block_id = v_block.id, updated_at = clock_timestamp()
  WHERE id = p_request_id
  RETURNING * INTO v_request;

  RETURN v_request;
END;
$$;

REVOKE ALL ON FUNCTION public.decide_lab_reservation_maintenance_request(uuid, boolean, text, boolean, uuid[], boolean)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decide_lab_reservation_maintenance_request(uuid, boolean, text, boolean, uuid[], boolean)
  TO authenticated, service_role;

-- O RBAC já nasce com estas ações separadas na migration 138 e nas migrations de Tablets:
-- Apoio Acadêmico recebe somente lab.manage; Técnico recebe lab.reserve e tablet.*.
-- Não removemos grants existentes aqui: o teste 150 valida o contrato sem operações destrutivas.

INSERT INTO public.role_permissions (role_id, action, scope)
SELECT id, 'reservelab.lab.manage', 'workspace'
FROM public.roles WHERE slug = 'apoio_academico' AND workspace_id IS NULL
ON CONFLICT (role_id, action, scope) DO NOTHING;

INSERT INTO public.role_permissions (role_id, action, scope)
SELECT id, 'reservelab.lab.reserve', 'workspace'
FROM public.roles WHERE slug = 'tec' AND workspace_id IS NULL
ON CONFLICT (role_id, action, scope) DO NOTHING;

COMMENT ON TABLE public.lab_reservation_maintenance_requests IS
  'Solicitações de manutenção abertas por técnicos e decididas manualmente pelo Apoio Acadêmico.';
COMMENT ON FUNCTION public.decide_lab_reservation_maintenance_request(uuid, boolean, text, boolean, uuid[], boolean) IS
  'Aprova ou recusa pedido de manutenção; aprovação confirma os IDs afetados, encerra reservas e cria evento de bloqueio na agenda.';

COMMIT;
