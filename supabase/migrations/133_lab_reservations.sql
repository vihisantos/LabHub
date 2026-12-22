-- 133: ReservaLab — reservas de laboratório no Supabase
-- Isolamento por workspace, autorização RBAC 2.0 e proteção concorrente de horários.
BEGIN;

CREATE TABLE IF NOT EXISTS public.lab_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  created_by uuid NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE RESTRICT,
  professor text NOT NULL CHECK (length(btrim(professor)) BETWEEN 2 AND 160),
  assunto text NOT NULL CHECK (length(btrim(assunto)) BETWEEN 2 AND 180),
  finalidade text NOT NULL CHECK (length(btrim(finalidade)) BETWEEN 2 AND 2000),
  observacoes text NOT NULL DEFAULT '' CHECK (length(observacoes) <= 2000),
  alunos integer CHECK (alunos IS NULL OR alunos BETWEEN 0 AND 500),
  data date NOT NULL,
  horario_inicio time NOT NULL,
  horario_fim time NOT NULL,
  labs text[] NOT NULL,
  status text NOT NULL DEFAULT 'ativa'
    CHECK (status IN ('pendente', 'ativa', 'rejeitada', 'cancelada', 'concluida')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lab_reservations_valid_interval CHECK (
    horario_inicio >= time '07:00'
    AND horario_fim <= time '20:00'
    AND horario_fim > horario_inicio
  ),
  CONSTRAINT lab_reservations_valid_labs CHECK (
    cardinality(labs) BETWEEN 1 AND 2
    AND array_to_string(labs, ',') ~ '^LAB[0-9]{2}(,LAB[0-9]{2})?$'
  )
);

CREATE INDEX IF NOT EXISTS idx_lab_reservations_workspace_date
  ON public.lab_reservations (workspace_id, data, horario_inicio)
  WHERE status = 'ativa';

CREATE INDEX IF NOT EXISTS idx_lab_reservations_workspace_id
  ON public.lab_reservations (workspace_id);

CREATE INDEX IF NOT EXISTS idx_lab_reservations_created_by
  ON public.lab_reservations (created_by);

COMMENT ON TABLE public.lab_reservations IS
  'Reservas de laboratório do ReservaLab. Separada de tablet_reservations; labs aceita LAB01, LAB02 ou ambos. Horários são locais do campus (America/Sao_Paulo).';

-- A Action é verificada no servidor/RLS. Override explícito (allow/deny)
-- prevalece sobre role_permissions, seguindo o RBAC 2.0.
CREATE OR REPLACE FUNCTION public.user_can_manage_lab_reservations(
  ws_id uuid,
  wanted_action text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN ws_id IS NULL OR auth.uid() IS NULL
      OR wanted_action NOT IN ('reservelab.lab.reserve', 'reservelab.lab.manage')
      THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.memberships m
      LEFT JOIN public.membership_overrides mo
        ON mo.membership_id = m.id
       AND mo.action = wanted_action
      WHERE m.profile_id = auth.uid()
        AND m.workspace_id = ws_id
        AND m.status = 'active'
        AND CASE
          WHEN mo.effect = 'deny' THEN false
          WHEN mo.effect = 'allow' THEN true
          ELSE EXISTS (
            SELECT 1
            FROM public.role_permissions rp
            WHERE rp.role_id = m.role_id
              AND rp.action = wanted_action
              AND rp.scope = 'workspace'
          )
        END
    )
  END
$$;

REVOKE ALL PRIVILEGES ON FUNCTION public.user_can_manage_lab_reservations(uuid, text) FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION public.user_can_manage_lab_reservations(uuid, text) FROM anon;
GRANT ALL PRIVILEGES ON FUNCTION public.user_can_manage_lab_reservations(uuid, text) TO authenticated;
GRANT ALL PRIVILEGES ON FUNCTION public.user_can_manage_lab_reservations(uuid, text) TO service_role;

-- NSA/Técnico: cria e gerencia somente as próprias reservas. ADM: gerencia todas.
DO $$
DECLARE
  v_tec uuid;
  v_adm uuid;
BEGIN
  SELECT id INTO v_tec FROM public.roles WHERE slug = 'tec' AND workspace_id IS NULL;
  SELECT id INTO v_adm FROM public.roles WHERE slug = 'adm' AND workspace_id IS NULL;
  IF v_tec IS NULL OR v_adm IS NULL THEN
    RAISE EXCEPTION 'FAIL: roles globais tec/adm ausentes; migration 036 precisa estar aplicada';
  END IF;

  INSERT INTO public.role_permissions (role_id, action, scope) VALUES
    (v_tec, 'reservelab.lab.reserve', 'workspace'),
    (v_adm, 'reservelab.lab.manage', 'workspace')
  ON CONFLICT (role_id, action, scope) DO NOTHING;

  IF NOT EXISTS (
    SELECT 1 FROM public.role_permissions
    WHERE role_id = v_tec AND action = 'reservelab.lab.reserve' AND scope = 'workspace'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.role_permissions
    WHERE role_id = v_adm AND action = 'reservelab.lab.manage' AND scope = 'workspace'
  ) THEN
    RAISE EXCEPTION 'FAIL: grants RBAC 2.0 de ReservaLab incompletos';
  END IF;
END $$;

ALTER TABLE public.lab_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lab_reservations FORCE ROW LEVEL SECURITY;

-- Respeita o bloqueio do módulo configurado no workspace também no acesso direto ao PostgREST.
CREATE OR REPLACE FUNCTION public.reservalab_workspace_enabled(ws_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.workspaces w
    WHERE w.id = ws_id
      AND NOT (COALESCE(w.disabled_apps, '[]'::jsonb) ? 'reservalab')
      AND (public.is_super_admin() OR public.user_belongs_to_workspace(w.id))
  )
$$;

REVOKE ALL PRIVILEGES ON FUNCTION public.reservalab_workspace_enabled(uuid) FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION public.reservalab_workspace_enabled(uuid) FROM anon;
GRANT ALL PRIVILEGES ON FUNCTION public.reservalab_workspace_enabled(uuid) TO authenticated;
GRANT ALL PRIVILEGES ON FUNCTION public.reservalab_workspace_enabled(uuid) TO service_role;


DROP POLICY IF EXISTS "lab_reservations_select" ON public.lab_reservations;
CREATE POLICY "lab_reservations_select"
  ON public.lab_reservations FOR SELECT TO authenticated
  USING (
    public.reservalab_workspace_enabled(workspace_id)
    AND (
      public.is_super_admin()
      OR public.user_belongs_to_workspace(workspace_id)
    )
  );

DROP POLICY IF EXISTS "lab_reservations_insert" ON public.lab_reservations;
CREATE POLICY "lab_reservations_insert"
  ON public.lab_reservations FOR INSERT TO authenticated
  WITH CHECK (
    public.reservalab_workspace_enabled(workspace_id)
    AND status = 'ativa'
    AND created_by = auth.uid()
    AND (
      public.is_super_admin()
      OR public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.reserve')
      OR public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.manage')
    )
  );

DROP POLICY IF EXISTS "lab_reservations_update" ON public.lab_reservations;
CREATE POLICY "lab_reservations_update"
  ON public.lab_reservations FOR UPDATE TO authenticated
  USING (
    public.reservalab_workspace_enabled(workspace_id)
    AND (
      public.is_super_admin()
      OR public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.manage')
      OR (
        created_by = auth.uid()
        AND public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.reserve')
      )
    )
  )
  WITH CHECK (
    public.reservalab_workspace_enabled(workspace_id)
    AND (
      public.is_super_admin()
      OR public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.manage')
      OR (
        created_by = auth.uid()
        AND public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.reserve')
      )
    )
  );

-- Sem DELETE físico: cancelamento é soft update de status='cancelada'.
REVOKE ALL PRIVILEGES ON public.lab_reservations FROM PUBLIC;
REVOKE ALL PRIVILEGES ON public.lab_reservations FROM anon;
REVOKE ALL PRIVILEGES ON public.lab_reservations FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON public.lab_reservations TO authenticated;
GRANT ALL ON public.lab_reservations TO service_role;

-- Serializa gravações por workspace antes de validar overlap, impedindo
-- duas requisições concorrentes de ocuparem o mesmo laboratório no intervalo.
CREATE OR REPLACE FUNCTION public.guard_lab_reservation_conflict()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.status <> 'ativa' THEN
    RAISE EXCEPTION 'lab_reservation_initial_status_must_be_active'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.data < (timezone('America/Sao_Paulo', now()))::date THEN
    IF TG_OP = 'INSERT' THEN
      RAISE EXCEPTION 'lab_reservation_date_in_past'
        USING ERRCODE = '23514';
    ELSIF NEW.data IS DISTINCT FROM OLD.data THEN
      RAISE EXCEPTION 'lab_reservation_date_in_past'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND (
    NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
    OR NEW.created_by IS DISTINCT FROM OLD.created_by
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  ) THEN
    RAISE EXCEPTION 'lab_reservation_audit_fields_are_immutable'
      USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.workspace_id::text, 0));

  IF NEW.status = 'ativa' AND EXISTS (
    SELECT 1
    FROM public.lab_reservations existing
    WHERE existing.workspace_id = NEW.workspace_id
      AND existing.data = NEW.data
      AND existing.status = 'ativa'
      AND existing.id <> NEW.id
      AND existing.labs && NEW.labs
      AND existing.horario_inicio < NEW.horario_fim
      AND existing.horario_fim > NEW.horario_inicio
  ) THEN
    RAISE EXCEPTION 'lab_reservation_conflict'
      USING ERRCODE = 'P0001',
            DETAIL = 'Um dos laboratórios selecionados já possui reserva ativa nesse intervalo.';
  END IF;

  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_lab_reservation_conflict ON public.lab_reservations;
CREATE TRIGGER trg_guard_lab_reservation_conflict
  BEFORE INSERT OR UPDATE
  ON public.lab_reservations
  FOR EACH ROW EXECUTE FUNCTION public.guard_lab_reservation_conflict();

REVOKE ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_conflict() FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_conflict() FROM anon;
REVOKE ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_conflict() FROM authenticated;
GRANT ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_conflict() TO service_role;

-- Cria o sino in-app e o evento de Push na mesma transação da reserva.
-- O outbox é durável no PostgreSQL; Redis/QStash apenas transportam a entrega.
CREATE OR REPLACE FUNCTION public.enqueue_lab_reservation_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_context text;
  v_title text;
  v_body text;
  v_notification_id text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_context := 'lab-created';
    v_title := 'Nova reserva de laboratório';
  ELSE
    v_context := 'lab-updated';
    IF NEW.status = 'cancelada' THEN
      v_title := 'Reserva de laboratório cancelada';
    ELSIF NEW.status = 'concluida' THEN
      v_title := 'Reserva de laboratório concluída';
    ELSE
      v_title := 'Reserva de laboratório atualizada';
    END IF;
  END IF;

  v_body := format(
    '%s · %s · %s · %s–%s',
    coalesce(NEW.professor, 'Professor'),
    coalesce(NEW.assunto, 'Aula'),
    to_char(NEW.data, 'DD/MM/YYYY'),
    to_char(NEW.horario_inicio, 'HH24:MI'),
    to_char(NEW.horario_fim, 'HH24:MI')
  ) || ' · ' || array_to_string(NEW.labs, ' + ');

  v_notification_id := 'lab-reservation:' || NEW.id::text || ':'
    || to_char(NEW.updated_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSUS');

  PERFORM public.notification_create_with_outbox(
    jsonb_build_object(
      'id', v_notification_id,
      'workspace_id', NEW.workspace_id,
      'title', v_title,
      'body', v_body,
      'type', 'system',
      'severity', 'info',
      'module', 'reservalab',
      'audience', 'workspace',
      'target_super_admin', false,
      'action_url', '/reservalab'
    ),
    jsonb_build_object(
      'title', v_title,
      'body', v_body,
      'module', 'reservalab',
      'context', v_context,
      'workspace_id', NEW.workspace_id,
      'reservation_id', NEW.id,
      'reservation_status', NEW.status,
      'updated_at', NEW.updated_at,
      'min_level', 'lab',
      'action_url', '/reservalab'
    )
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_lab_reservation_notification_outbox ON public.lab_reservations;
CREATE TRIGGER trg_lab_reservation_notification_outbox
  AFTER INSERT OR UPDATE OF professor, assunto, finalidade, observacoes, alunos,
    data, horario_inicio, horario_fim, labs, status
  ON public.lab_reservations
  FOR EACH ROW EXECUTE FUNCTION public.enqueue_lab_reservation_notification();

REVOKE ALL PRIVILEGES ON FUNCTION public.enqueue_lab_reservation_notification() FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION public.enqueue_lab_reservation_notification() FROM anon;
REVOKE ALL PRIVILEGES ON FUNCTION public.enqueue_lab_reservation_notification() FROM authenticated;
GRANT ALL PRIVILEGES ON FUNCTION public.enqueue_lab_reservation_notification() TO service_role;

COMMIT;

  )
);

CREATE INDEX IF NOT EXISTS idx_lab_reservations_workspace_date
  ON public.lab_reservations (workspace_id, data, horario_inicio)
  WHERE status = 'ativa';

CREATE INDEX IF NOT EXISTS idx_lab_reservations_workspace_id
  ON public.lab_reservations (workspace_id);

CREATE INDEX IF NOT EXISTS idx_lab_reservations_created_by
  ON public.lab_reservations (created_by);

COMMENT ON TABLE public.lab_reservations IS
  'Reservas de laboratório do ReservaLab. Separada de tablet_reservations; labs aceita LAB01, LAB02 ou ambos. Horários são locais do campus (America/Sao_Paulo).';

-- A Action é verificada no servidor/RLS. Override explícito (allow/deny)
-- prevalece sobre role_permissions, seguindo o RBAC 2.0.
CREATE OR REPLACE FUNCTION public.user_can_manage_lab_reservations(
  ws_id uuid,
  wanted_action text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN ws_id IS NULL OR auth.uid() IS NULL
      OR wanted_action NOT IN ('reservelab.lab.reserve', 'reservelab.lab.manage')
      THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.memberships m
      LEFT JOIN public.membership_overrides mo
        ON mo.membership_id = m.id
       AND mo.action = wanted_action
      WHERE m.profile_id = auth.uid()
        AND m.workspace_id = ws_id
        AND m.status = 'active'
        AND CASE
          WHEN mo.effect = 'deny' THEN false
          WHEN mo.effect = 'allow' THEN true
          ELSE EXISTS (
            SELECT 1
            FROM public.role_permissions rp
            WHERE rp.role_id = m.role_id
              AND rp.action = wanted_action
              AND rp.scope = 'workspace'
          )
        END
    )
  END
$$;

REVOKE ALL PRIVILEGES ON FUNCTION public.user_can_manage_lab_reservations(uuid, text) FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION public.user_can_manage_lab_reservations(uuid, text) FROM anon;
GRANT ALL PRIVILEGES ON FUNCTION public.user_can_manage_lab_reservations(uuid, text) TO authenticated;
GRANT ALL PRIVILEGES ON FUNCTION public.user_can_manage_lab_reservations(uuid, text) TO service_role;

-- NSA/Técnico: cria e gerencia somente as próprias reservas. ADM: gerencia todas.
DO $$
DECLARE
  v_tec uuid;
  v_adm uuid;
BEGIN
  SELECT id INTO v_tec FROM public.roles WHERE slug = 'tec' AND workspace_id IS NULL;
  SELECT id INTO v_adm FROM public.roles WHERE slug = 'adm' AND workspace_id IS NULL;
  IF v_tec IS NULL OR v_adm IS NULL THEN
    RAISE EXCEPTION 'FAIL: roles globais tec/adm ausentes; migration 036 precisa estar aplicada';
  END IF;

  INSERT INTO public.role_permissions (role_id, action, scope) VALUES
    (v_tec, 'reservelab.lab.reserve', 'workspace'),
    (v_adm, 'reservelab.lab.manage', 'workspace')
  ON CONFLICT (role_id, action, scope) DO NOTHING;

  IF NOT EXISTS (
    SELECT 1 FROM public.role_permissions
    WHERE role_id = v_tec AND action = 'reservelab.lab.reserve' AND scope = 'workspace'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.role_permissions
    WHERE role_id = v_adm AND action = 'reservelab.lab.manage' AND scope = 'workspace'
  ) THEN
    RAISE EXCEPTION 'FAIL: grants RBAC 2.0 de ReservaLab incompletos';
  END IF;
END $$;

ALTER TABLE public.lab_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lab_reservations FORCE ROW LEVEL SECURITY;

-- Respeita o bloqueio do módulo configurado no workspace também no acesso direto ao PostgREST.
CREATE OR REPLACE FUNCTION public.reservalab_workspace_enabled(ws_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.workspaces w
    WHERE w.id = ws_id
      AND NOT (COALESCE(w.disabled_apps, '[]'::jsonb) ? 'reservalab')
      AND (public.is_super_admin() OR public.user_belongs_to_workspace(w.id))
  )
$$;

REVOKE ALL PRIVILEGES ON FUNCTION public.reservalab_workspace_enabled(uuid) FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION public.reservalab_workspace_enabled(uuid) FROM anon;
GRANT ALL PRIVILEGES ON FUNCTION public.reservalab_workspace_enabled(uuid) TO authenticated;
GRANT ALL PRIVILEGES ON FUNCTION public.reservalab_workspace_enabled(uuid) TO service_role;


DROP POLICY IF EXISTS "lab_reservations_select" ON public.lab_reservations;
CREATE POLICY "lab_reservations_select"
  ON public.lab_reservations FOR SELECT TO authenticated
  USING (
    public.reservalab_workspace_enabled(workspace_id)
    AND (
      public.is_super_admin()
      OR public.user_belongs_to_workspace(workspace_id)
    )
  );

DROP POLICY IF EXISTS "lab_reservations_insert" ON public.lab_reservations;
CREATE POLICY "lab_reservations_insert"
  ON public.lab_reservations FOR INSERT TO authenticated
  WITH CHECK (
    public.reservalab_workspace_enabled(workspace_id)
    AND status = 'ativa'
    AND created_by = auth.uid()
    AND (
      public.is_super_admin()
      OR public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.reserve')
      OR public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.manage')
    )
  );

DROP POLICY IF EXISTS "lab_reservations_update" ON public.lab_reservations;
CREATE POLICY "lab_reservations_update"
  ON public.lab_reservations FOR UPDATE TO authenticated
  USING (
    public.reservalab_workspace_enabled(workspace_id)
    AND (
      public.is_super_admin()
      OR public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.manage')
      OR (
        created_by = auth.uid()
        AND public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.reserve')
      )
    )
  )
  WITH CHECK (
    public.reservalab_workspace_enabled(workspace_id)
    AND (
      public.is_super_admin()
      OR public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.manage')
      OR (
        created_by = auth.uid()
        AND public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.reserve')
      )
    )
  );

-- Sem DELETE físico: cancelamento é soft update de status='cancelada'.
REVOKE ALL PRIVILEGES ON public.lab_reservations FROM PUBLIC;
REVOKE ALL PRIVILEGES ON public.lab_reservations FROM anon;
REVOKE ALL PRIVILEGES ON public.lab_reservations FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON public.lab_reservations TO authenticated;
GRANT ALL ON public.lab_reservations TO service_role;

-- Serializa gravações por workspace antes de validar overlap, impedindo
-- duas requisições concorrentes de ocuparem o mesmo laboratório no intervalo.
CREATE OR REPLACE FUNCTION public.guard_lab_reservation_conflict()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.status <> 'ativa' THEN
    RAISE EXCEPTION 'lab_reservation_initial_status_must_be_active'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.data < (timezone('America/Sao_Paulo', now()))::date THEN
    IF TG_OP = 'INSERT' THEN
      RAISE EXCEPTION 'lab_reservation_date_in_past'
        USING ERRCODE = '23514';
    ELSIF NEW.data IS DISTINCT FROM OLD.data THEN
      RAISE EXCEPTION 'lab_reservation_date_in_past'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND (
    NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
    OR NEW.created_by IS DISTINCT FROM OLD.created_by
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  ) THEN
    RAISE EXCEPTION 'lab_reservation_audit_fields_are_immutable'
      USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.workspace_id::text, 0));

  IF NEW.status = 'ativa' AND EXISTS (
    SELECT 1
    FROM public.lab_reservations existing
    WHERE existing.workspace_id = NEW.workspace_id
      AND existing.data = NEW.data
      AND existing.status = 'ativa'
      AND existing.id <> NEW.id
      AND existing.labs && NEW.labs
      AND existing.horario_inicio < NEW.horario_fim
      AND existing.horario_fim > NEW.horario_inicio
  ) THEN
    RAISE EXCEPTION 'lab_reservation_conflict'
      USING ERRCODE = 'P0001',
            DETAIL = 'Um dos laboratórios selecionados já possui reserva ativa nesse intervalo.';
  END IF;

  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_lab_reservation_conflict ON public.lab_reservations;
CREATE TRIGGER trg_guard_lab_reservation_conflict
  BEFORE INSERT OR UPDATE
  ON public.lab_reservations
  FOR EACH ROW EXECUTE FUNCTION public.guard_lab_reservation_conflict();

REVOKE ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_conflict() FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_conflict() FROM anon;
REVOKE ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_conflict() FROM authenticated;
GRANT ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_conflict() TO service_role;

-- Cria o sino in-app e o evento de Push na mesma transação da reserva.
-- O outbox é durável no PostgreSQL; Redis/QStash apenas transportam a entrega.
CREATE OR REPLACE FUNCTION public.enqueue_lab_reservation_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_context text;
  v_title text;
  v_body text;
  v_notification_id text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_context := 'lab-created';
    v_title := 'Nova reserva de laboratório';
  ELSE
    v_context := 'lab-updated';
    IF NEW.status = 'cancelada' THEN
      v_title := 'Reserva de laboratório cancelada';
    ELSIF NEW.status = 'concluida' THEN
      v_title := 'Reserva de laboratório concluída';
    ELSE
      v_title := 'Reserva de laboratório atualizada';
    END IF;
  END IF;

  v_body := format(
    '%s · %s · %s · %s–%s',
    coalesce(NEW.professor, 'Professor'),
    coalesce(NEW.assunto, 'Aula'),
    to_char(NEW.data, 'DD/MM/YYYY'),
    to_char(NEW.horario_inicio, 'HH24:MI'),
    to_char(NEW.horario_fim, 'HH24:MI')
  ) || ' · ' || array_to_string(NEW.labs, ' + ');

  v_notification_id := 'lab-reservation:' || NEW.id::text || ':'
    || to_char(NEW.updated_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSUS');

  PERFORM public.notification_create_with_outbox(
    jsonb_build_object(
      'id', v_notification_id,
      'workspace_id', NEW.workspace_id,
      'title', v_title,
      'body', v_body,
      'type', 'system',
      'severity', 'info',
      'module', 'reservalab',
      'audience', 'workspace',
      'target_super_admin', false,
      'action_url', '/reservalab'
    ),
    jsonb_build_object(
      'title', v_title,
      'body', v_body,
      'module', 'reservalab',
      'context', v_context,
      'workspace_id', NEW.workspace_id,
      'reservation_id', NEW.id,
      'reservation_status', NEW.status,
      'updated_at', NEW.updated_at,
      'min_level', 'lab',
      'action_url', '/reservalab'
    )
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_lab_reservation_notification_outbox ON public.lab_reservations;
CREATE TRIGGER trg_lab_reservation_notification_outbox
  AFTER INSERT OR UPDATE OF professor, assunto, finalidade, observacoes, alunos,
    data, horario_inicio, horario_fim, labs, status
  ON public.lab_reservations
  FOR EACH ROW EXECUTE FUNCTION public.enqueue_lab_reservation_notification();

REVOKE ALL PRIVILEGES ON FUNCTION public.enqueue_lab_reservation_notification() FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION public.enqueue_lab_reservation_notification() FROM anon;
REVOKE ALL PRIVILEGES ON FUNCTION public.enqueue_lab_reservation_notification() FROM authenticated;
GRANT ALL PRIVILEGES ON FUNCTION public.enqueue_lab_reservation_notification() TO service_role;

COMMIT;

  );

CREATE INDEX IF NOT EXISTS idx_lab_reservations_workspace_date
  ON public.lab_reservations (workspace_id, data, horario_inicio)
  WHERE status = 'ativa';

CREATE INDEX IF NOT EXISTS idx_lab_reservations_workspace_id
  ON public.lab_reservations (workspace_id);

CREATE INDEX IF NOT EXISTS idx_lab_reservations_created_by
  ON public.lab_reservations (created_by);

COMMENT ON TABLE public.lab_reservations IS
  'Reservas de laboratório do ReservaLab. Separada de tablet_reservations; labs aceita LAB01, LAB02 ou ambos. Horários são locais do campus (America/Sao_Paulo).';

-- A Action é verificada no servidor/RLS. Override explícito (allow/deny)
-- prevalece sobre role_permissions, seguindo o RBAC 2.0.
CREATE OR REPLACE FUNCTION public.user_can_manage_lab_reservations(
  ws_id uuid,
  wanted_action text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN ws_id IS NULL OR auth.uid() IS NULL
      OR wanted_action NOT IN ('reservelab.lab.reserve', 'reservelab.lab.manage')
      THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.memberships m
      LEFT JOIN public.membership_overrides mo
        ON mo.membership_id = m.id
       AND mo.action = wanted_action
      WHERE m.profile_id = auth.uid()
        AND m.workspace_id = ws_id
        AND m.status = 'active'
        AND CASE
          WHEN mo.effect = 'deny' THEN false
          WHEN mo.effect = 'allow' THEN true
          ELSE EXISTS (
            SELECT 1
            FROM public.role_permissions rp
            WHERE rp.role_id = m.role_id
              AND rp.action = wanted_action
              AND rp.scope = 'workspace'
          )
        END
    )
  END
$$;

REVOKE ALL PRIVILEGES ON FUNCTION public.user_can_manage_lab_reservations(uuid, text) FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION public.user_can_manage_lab_reservations(uuid, text) FROM anon;
GRANT ALL PRIVILEGES ON FUNCTION public.user_can_manage_lab_reservations(uuid, text) TO authenticated;
GRANT ALL PRIVILEGES ON FUNCTION public.user_can_manage_lab_reservations(uuid, text) TO service_role;

-- NSA/Técnico: cria e gerencia somente as próprias reservas. ADM: gerencia todas.
DO $$
DECLARE
  v_tec uuid;
  v_adm uuid;
BEGIN
  SELECT id INTO v_tec FROM public.roles WHERE slug = 'tec' AND workspace_id IS NULL;
  SELECT id INTO v_adm FROM public.roles WHERE slug = 'adm' AND workspace_id IS NULL;
  IF v_tec IS NULL OR v_adm IS NULL THEN
    RAISE EXCEPTION 'FAIL: roles globais tec/adm ausentes; migration 036 precisa estar aplicada';
  END IF;

  INSERT INTO public.role_permissions (role_id, action, scope) VALUES
    (v_tec, 'reservelab.lab.reserve', 'workspace'),
    (v_adm, 'reservelab.lab.manage', 'workspace')
  ON CONFLICT (role_id, action, scope) DO NOTHING;

  IF NOT EXISTS (
    SELECT 1 FROM public.role_permissions
    WHERE role_id = v_tec AND action = 'reservelab.lab.reserve' AND scope = 'workspace'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.role_permissions
    WHERE role_id = v_adm AND action = 'reservelab.lab.manage' AND scope = 'workspace'
  ) THEN
    RAISE EXCEPTION 'FAIL: grants RBAC 2.0 de ReservaLab incompletos';
  END IF;
END $$;

ALTER TABLE public.lab_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lab_reservations FORCE ROW LEVEL SECURITY;

-- Respeita o bloqueio do módulo configurado no workspace também no acesso direto ao PostgREST.
CREATE OR REPLACE FUNCTION public.reservalab_workspace_enabled(ws_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.workspaces w
    WHERE w.id = ws_id
      AND NOT (COALESCE(w.disabled_apps, '[]'::jsonb) ? 'reservalab')
      AND (public.is_super_admin() OR public.user_belongs_to_workspace(w.id))
  )
$$;

REVOKE ALL PRIVILEGES ON FUNCTION public.reservalab_workspace_enabled(uuid) FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION public.reservalab_workspace_enabled(uuid) FROM anon;
GRANT ALL PRIVILEGES ON FUNCTION public.reservalab_workspace_enabled(uuid) TO authenticated;
GRANT ALL PRIVILEGES ON FUNCTION public.reservalab_workspace_enabled(uuid) TO service_role;


DROP POLICY IF EXISTS "lab_reservations_select" ON public.lab_reservations;
CREATE POLICY "lab_reservations_select"
  ON public.lab_reservations FOR SELECT TO authenticated
  USING (
    public.reservalab_workspace_enabled(workspace_id)
    AND (
      public.is_super_admin()
      OR public.user_belongs_to_workspace(workspace_id)
    )
  );

DROP POLICY IF EXISTS "lab_reservations_insert" ON public.lab_reservations;
CREATE POLICY "lab_reservations_insert"
  ON public.lab_reservations FOR INSERT TO authenticated
  WITH CHECK (
    public.reservalab_workspace_enabled(workspace_id)
    AND status = 'ativa'
    AND created_by = auth.uid()
    AND (
      public.is_super_admin()
      OR public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.reserve')
      OR public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.manage')
    )
  );

DROP POLICY IF EXISTS "lab_reservations_update" ON public.lab_reservations;
CREATE POLICY "lab_reservations_update"
  ON public.lab_reservations FOR UPDATE TO authenticated
  USING (
    public.reservalab_workspace_enabled(workspace_id)
    AND (
      public.is_super_admin()
      OR public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.manage')
      OR (
        created_by = auth.uid()
        AND public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.reserve')
      )
    )
  )
  WITH CHECK (
    public.reservalab_workspace_enabled(workspace_id)
    AND (
      public.is_super_admin()
      OR public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.manage')
      OR (
        created_by = auth.uid()
        AND public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.reserve')
      )
    )
  );

-- Sem DELETE físico: cancelamento é soft update de status='cancelada'.
REVOKE ALL PRIVILEGES ON public.lab_reservations FROM PUBLIC;
REVOKE ALL PRIVILEGES ON public.lab_reservations FROM anon;
REVOKE ALL PRIVILEGES ON public.lab_reservations FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON public.lab_reservations TO authenticated;
GRANT ALL ON public.lab_reservations TO service_role;

-- Serializa gravações por workspace antes de validar overlap, impedindo
-- duas requisições concorrentes de ocuparem o mesmo laboratório no intervalo.
CREATE OR REPLACE FUNCTION public.guard_lab_reservation_conflict()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.status <> 'ativa' THEN
    RAISE EXCEPTION 'lab_reservation_initial_status_must_be_active'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.data < (timezone('America/Sao_Paulo', now()))::date THEN
    IF TG_OP = 'INSERT' THEN
      RAISE EXCEPTION 'lab_reservation_date_in_past'
        USING ERRCODE = '23514';
    ELSIF NEW.data IS DISTINCT FROM OLD.data THEN
      RAISE EXCEPTION 'lab_reservation_date_in_past'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND (
    NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
    OR NEW.created_by IS DISTINCT FROM OLD.created_by
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  ) THEN
    RAISE EXCEPTION 'lab_reservation_audit_fields_are_immutable'
      USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.workspace_id::text, 0));

  IF NEW.status = 'ativa' AND EXISTS (
    SELECT 1
    FROM public.lab_reservations existing
    WHERE existing.workspace_id = NEW.workspace_id
      AND existing.data = NEW.data
      AND existing.status = 'ativa'
      AND existing.id <> NEW.id
      AND existing.labs && NEW.labs
      AND existing.horario_inicio < NEW.horario_fim
      AND existing.horario_fim > NEW.horario_inicio
  ) THEN
    RAISE EXCEPTION 'lab_reservation_conflict'
      USING ERRCODE = 'P0001',
            DETAIL = 'Um dos laboratórios selecionados já possui reserva ativa nesse intervalo.';
  END IF;

  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_lab_reservation_conflict ON public.lab_reservations;
CREATE TRIGGER trg_guard_lab_reservation_conflict
  BEFORE INSERT OR UPDATE
  ON public.lab_reservations
  FOR EACH ROW EXECUTE FUNCTION public.guard_lab_reservation_conflict();

REVOKE ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_conflict() FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_conflict() FROM anon;
REVOKE ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_conflict() FROM authenticated;
GRANT ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_conflict() TO service_role;

-- Cria o sino in-app e o evento de Push na mesma transação da reserva.
-- O outbox é durável no PostgreSQL; Redis/QStash apenas transportam a entrega.
CREATE OR REPLACE FUNCTION public.enqueue_lab_reservation_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_context text;
  v_title text;
  v_body text;
  v_notification_id text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_context := 'lab-created';
    v_title := 'Nova reserva de laboratório';
  ELSE
    v_context := 'lab-updated';
    IF NEW.status = 'cancelada' THEN
      v_title := 'Reserva de laboratório cancelada';
    ELSIF NEW.status = 'concluida' THEN
      v_title := 'Reserva de laboratório concluída';
    ELSE
      v_title := 'Reserva de laboratório atualizada';
    END IF;
  END IF;

  v_body := format(
    '%s · %s · %s · %s–%s',
    coalesce(NEW.professor, 'Professor'),
    coalesce(NEW.assunto, 'Aula'),
    to_char(NEW.data, 'DD/MM/YYYY'),
    to_char(NEW.horario_inicio, 'HH24:MI'),
    to_char(NEW.horario_fim, 'HH24:MI')
  ) || ' · ' || array_to_string(NEW.labs, ' + ');

  v_notification_id := 'lab-reservation:' || NEW.id::text || ':'
    || to_char(NEW.updated_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSUS');

  PERFORM public.notification_create_with_outbox(
    jsonb_build_object(
      'id', v_notification_id,
      'workspace_id', NEW.workspace_id,
      'title', v_title,
      'body', v_body,
      'type', 'system',
      'severity', 'info',
      'module', 'reservalab',
      'audience', 'workspace',
      'target_super_admin', false,
      'action_url', '/reservalab'
    ),
    jsonb_build_object(
      'title', v_title,
      'body', v_body,
      'module', 'reservalab',
      'context', v_context,
      'workspace_id', NEW.workspace_id,
      'reservation_id', NEW.id,
      'reservation_status', NEW.status,
      'updated_at', NEW.updated_at,
      'min_level', 'lab',
      'action_url', '/reservalab'
    )
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_lab_reservation_notification_outbox ON public.lab_reservations;
CREATE TRIGGER trg_lab_reservation_notification_outbox
  AFTER INSERT OR UPDATE OF professor, assunto, finalidade, observacoes, alunos,
    data, horario_inicio, horario_fim, labs, status
  ON public.lab_reservations
  FOR EACH ROW EXECUTE FUNCTION public.enqueue_lab_reservation_notification();

REVOKE ALL PRIVILEGES ON FUNCTION public.enqueue_lab_reservation_notification() FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION public.enqueue_lab_reservation_notification() FROM anon;
REVOKE ALL PRIVILEGES ON FUNCTION public.enqueue_lab_reservation_notification() FROM authenticated;
GRANT ALL PRIVILEGES ON FUNCTION public.enqueue_lab_reservation_notification() TO service_role;

COMMIT;

  )
);

CREATE INDEX IF NOT EXISTS idx_lab_reservations_workspace_date
  ON public.lab_reservations (workspace_id, data, horario_inicio)
  WHERE status = 'ativa';

CREATE INDEX IF NOT EXISTS idx_lab_reservations_workspace_id
  ON public.lab_reservations (workspace_id);

CREATE INDEX IF NOT EXISTS idx_lab_reservations_created_by
  ON public.lab_reservations (created_by);

COMMENT ON TABLE public.lab_reservations IS
  'Reservas de laboratório do ReservaLab. Separada de tablet_reservations; labs aceita LAB01, LAB02 ou ambos. Horários são locais do campus (America/Sao_Paulo).';

-- A Action é verificada no servidor/RLS. Override explícito (allow/deny)
-- prevalece sobre role_permissions, seguindo o RBAC 2.0.
CREATE OR REPLACE FUNCTION public.user_can_manage_lab_reservations(
  ws_id uuid,
  wanted_action text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN ws_id IS NULL OR auth.uid() IS NULL
      OR wanted_action NOT IN ('reservelab.lab.reserve', 'reservelab.lab.manage')
      THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.memberships m
      LEFT JOIN public.membership_overrides mo
        ON mo.membership_id = m.id
       AND mo.action = wanted_action
      WHERE m.profile_id = auth.uid()
        AND m.workspace_id = ws_id
        AND m.status = 'active'
        AND CASE
          WHEN mo.effect = 'deny' THEN false
          WHEN mo.effect = 'allow' THEN true
          ELSE EXISTS (
            SELECT 1
            FROM public.role_permissions rp
            WHERE rp.role_id = m.role_id
              AND rp.action = wanted_action
              AND rp.scope = 'workspace'
          )
        END
    )
  END
$$;

REVOKE ALL PRIVILEGES ON FUNCTION public.user_can_manage_lab_reservations(uuid, text) FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION public.user_can_manage_lab_reservations(uuid, text) FROM anon;
GRANT ALL PRIVILEGES ON FUNCTION public.user_can_manage_lab_reservations(uuid, text) TO authenticated;
GRANT ALL PRIVILEGES ON FUNCTION public.user_can_manage_lab_reservations(uuid, text) TO service_role;

-- NSA/Técnico: cria e gerencia somente as próprias reservas. ADM: gerencia todas.
DO $$
DECLARE
  v_tec uuid;
  v_adm uuid;
BEGIN
  SELECT id INTO v_tec FROM public.roles WHERE slug = 'tec' AND workspace_id IS NULL;
  SELECT id INTO v_adm FROM public.roles WHERE slug = 'adm' AND workspace_id IS NULL;
  IF v_tec IS NULL OR v_adm IS NULL THEN
    RAISE EXCEPTION 'FAIL: roles globais tec/adm ausentes; migration 036 precisa estar aplicada';
  END IF;

  INSERT INTO public.role_permissions (role_id, action, scope) VALUES
    (v_tec, 'reservelab.lab.reserve', 'workspace'),
    (v_adm, 'reservelab.lab.manage', 'workspace')
  ON CONFLICT (role_id, action, scope) DO NOTHING;

  IF NOT EXISTS (
    SELECT 1 FROM public.role_permissions
    WHERE role_id = v_tec AND action = 'reservelab.lab.reserve' AND scope = 'workspace'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.role_permissions
    WHERE role_id = v_adm AND action = 'reservelab.lab.manage' AND scope = 'workspace'
  ) THEN
    RAISE EXCEPTION 'FAIL: grants RBAC 2.0 de ReservaLab incompletos';
  END IF;
END $$;

ALTER TABLE public.lab_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lab_reservations FORCE ROW LEVEL SECURITY;

-- Respeita o bloqueio do módulo configurado no workspace também no acesso direto ao PostgREST.
CREATE OR REPLACE FUNCTION public.reservalab_workspace_enabled(ws_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.workspaces w
    WHERE w.id = ws_id
      AND NOT (COALESCE(w.disabled_apps, '[]'::jsonb) ? 'reservalab')
      AND (public.is_super_admin() OR public.user_belongs_to_workspace(w.id))
  )
$$;

REVOKE ALL PRIVILEGES ON FUNCTION public.reservalab_workspace_enabled(uuid) FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION public.reservalab_workspace_enabled(uuid) FROM anon;
GRANT ALL PRIVILEGES ON FUNCTION public.reservalab_workspace_enabled(uuid) TO authenticated;
GRANT ALL PRIVILEGES ON FUNCTION public.reservalab_workspace_enabled(uuid) TO service_role;


DROP POLICY IF EXISTS "lab_reservations_select" ON public.lab_reservations;
CREATE POLICY "lab_reservations_select"
  ON public.lab_reservations FOR SELECT TO authenticated
  USING (
    public.reservalab_workspace_enabled(workspace_id)
    AND (
      public.is_super_admin()
      OR public.user_belongs_to_workspace(workspace_id)
    )
  );

DROP POLICY IF EXISTS "lab_reservations_insert" ON public.lab_reservations;
CREATE POLICY "lab_reservations_insert"
  ON public.lab_reservations FOR INSERT TO authenticated
  WITH CHECK (
    public.reservalab_workspace_enabled(workspace_id)
    AND status = 'ativa'
    AND created_by = auth.uid()
    AND (
      public.is_super_admin()
      OR public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.reserve')
      OR public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.manage')
    )
  );

DROP POLICY IF EXISTS "lab_reservations_update" ON public.lab_reservations;
CREATE POLICY "lab_reservations_update"
  ON public.lab_reservations FOR UPDATE TO authenticated
  USING (
    public.reservalab_workspace_enabled(workspace_id)
    AND (
      public.is_super_admin()
      OR public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.manage')
      OR (
        created_by = auth.uid()
        AND public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.reserve')
      )
    )
  )
  WITH CHECK (
    public.reservalab_workspace_enabled(workspace_id)
    AND (
      public.is_super_admin()
      OR public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.manage')
      OR (
        created_by = auth.uid()
        AND public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.reserve')
      )
    )
  );

-- Sem DELETE físico: cancelamento é soft update de status='cancelada'.
REVOKE ALL PRIVILEGES ON public.lab_reservations FROM PUBLIC;
REVOKE ALL PRIVILEGES ON public.lab_reservations FROM anon;
REVOKE ALL PRIVILEGES ON public.lab_reservations FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON public.lab_reservations TO authenticated;
GRANT ALL ON public.lab_reservations TO service_role;

-- Serializa gravações por workspace antes de validar overlap, impedindo
-- duas requisições concorrentes de ocuparem o mesmo laboratório no intervalo.
CREATE OR REPLACE FUNCTION public.guard_lab_reservation_conflict()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.status <> 'ativa' THEN
    RAISE EXCEPTION 'lab_reservation_initial_status_must_be_active'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.data < (timezone('America/Sao_Paulo', now()))::date THEN
    IF TG_OP = 'INSERT' THEN
      RAISE EXCEPTION 'lab_reservation_date_in_past'
        USING ERRCODE = '23514';
    ELSIF NEW.data IS DISTINCT FROM OLD.data THEN
      RAISE EXCEPTION 'lab_reservation_date_in_past'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND (
    NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
    OR NEW.created_by IS DISTINCT FROM OLD.created_by
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  ) THEN
    RAISE EXCEPTION 'lab_reservation_audit_fields_are_immutable'
      USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.workspace_id::text, 0));

  IF NEW.status = 'ativa' AND EXISTS (
    SELECT 1
    FROM public.lab_reservations existing
    WHERE existing.workspace_id = NEW.workspace_id
      AND existing.data = NEW.data
      AND existing.status = 'ativa'
      AND existing.id <> NEW.id
      AND existing.labs && NEW.labs
      AND existing.horario_inicio < NEW.horario_fim
      AND existing.horario_fim > NEW.horario_inicio
  ) THEN
    RAISE EXCEPTION 'lab_reservation_conflict'
      USING ERRCODE = 'P0001',
            DETAIL = 'Um dos laboratórios selecionados já possui reserva ativa nesse intervalo.';
  END IF;

  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_lab_reservation_conflict ON public.lab_reservations;
CREATE TRIGGER trg_guard_lab_reservation_conflict
  BEFORE INSERT OR UPDATE
  ON public.lab_reservations
  FOR EACH ROW EXECUTE FUNCTION public.guard_lab_reservation_conflict();

REVOKE ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_conflict() FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_conflict() FROM anon;
REVOKE ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_conflict() FROM authenticated;
GRANT ALL PRIVILEGES ON FUNCTION public.guard_lab_reservation_conflict() TO service_role;

-- Cria o sino in-app e o evento de Push na mesma transação da reserva.
-- O outbox é durável no PostgreSQL; Redis/QStash apenas transportam a entrega.
CREATE OR REPLACE FUNCTION public.enqueue_lab_reservation_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_context text;
  v_title text;
  v_body text;
  v_notification_id text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_context := 'lab-created';
    v_title := 'Nova reserva de laboratório';
  ELSE
    v_context := 'lab-updated';
    IF NEW.status = 'cancelada' THEN
      v_title := 'Reserva de laboratório cancelada';
    ELSIF NEW.status = 'concluida' THEN
      v_title := 'Reserva de laboratório concluída';
    ELSE
      v_title := 'Reserva de laboratório atualizada';
    END IF;
  END IF;

  v_body := format(
    '%s · %s · %s · %s–%s',
    coalesce(NEW.professor, 'Professor'),
    coalesce(NEW.assunto, 'Aula'),
    to_char(NEW.data, 'DD/MM/YYYY'),
    to_char(NEW.horario_inicio, 'HH24:MI'),
    to_char(NEW.horario_fim, 'HH24:MI')
  ) || ' · ' || array_to_string(NEW.labs, ' + ');

  v_notification_id := 'lab-reservation:' || NEW.id::text || ':'
    || to_char(NEW.updated_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSUS');

  PERFORM public.notification_create_with_outbox(
    jsonb_build_object(
      'id', v_notification_id,
      'workspace_id', NEW.workspace_id,
      'title', v_title,
      'body', v_body,
      'type', 'system',
      'severity', 'info',
      'module', 'reservalab',
      'audience', 'workspace',
      'target_super_admin', false,
      'action_url', '/reservalab'
    ),
    jsonb_build_object(
      'title', v_title,
      'body', v_body,
      'module', 'reservalab',
      'context', v_context,
      'workspace_id', NEW.workspace_id,
      'reservation_id', NEW.id,
      'reservation_status', NEW.status,
      'updated_at', NEW.updated_at,
      'min_level', 'lab',
      'action_url', '/reservalab'
    )
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_lab_reservation_notification_outbox ON public.lab_reservations;
CREATE TRIGGER trg_lab_reservation_notification_outbox
  AFTER INSERT OR UPDATE OF professor, assunto, finalidade, observacoes, alunos,
    data, horario_inicio, horario_fim, labs, status
  ON public.lab_reservations
  FOR EACH ROW EXECUTE FUNCTION public.enqueue_lab_reservation_notification();

REVOKE ALL PRIVILEGES ON FUNCTION public.enqueue_lab_reservation_notification() FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION public.enqueue_lab_reservation_notification() FROM anon;
REVOKE ALL PRIVILEGES ON FUNCTION public.enqueue_lab_reservation_notification() FROM authenticated;
GRANT ALL PRIVILEGES ON FUNCTION public.enqueue_lab_reservation_notification() TO service_role;

COMMIT;
