-- 137: ReservaLab — autoria imutável e trilha de auditoria visual.
-- Guarda o criador original e cada alteração com snapshot de nome/foto do autor.
BEGIN;

-- 133 já foi aplicada no staging. Evoluções do fluxo de aprovação entram
-- nesta migration, sem reescrever o checksum da migration inicial.
ALTER TABLE public.lab_reservations
  ADD COLUMN IF NOT EXISTS created_by_name text,
  ADD COLUMN IF NOT EXISTS created_by_avatar text,
  ADD COLUMN IF NOT EXISTS rejection_reason text,
  ADD COLUMN IF NOT EXISTS decided_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS decided_at timestamptz;

ALTER TABLE public.lab_reservations
  ALTER COLUMN status SET DEFAULT 'pendente';

-- A tabela 133 já existia no staging com os CHECKs iniciais. Substituímos
-- somente esses dois contratos: o fluxo agora tem solicitações e o catálogo
-- de laboratórios é validado também contra workspaces.lab_count pela migration 135.
ALTER TABLE public.lab_reservations
  DROP CONSTRAINT IF EXISTS lab_reservations_status_check,
  ADD CONSTRAINT lab_reservations_status_check
    CHECK (status IN ('pendente', 'ativa', 'rejeitada', 'cancelada', 'concluida')),
  DROP CONSTRAINT IF EXISTS lab_reservations_valid_labs,
  ADD CONSTRAINT lab_reservations_valid_labs
    CHECK (
      cardinality(labs) BETWEEN 1 AND 20
      AND labs <@ ARRAY[
        'LAB01','LAB02','LAB03','LAB04','LAB05','LAB06','LAB07','LAB08','LAB09','LAB10',
        'LAB11','LAB12','LAB13','LAB14','LAB15','LAB16','LAB17','LAB18','LAB19','LAB20'
      ]::text[]
    );

DROP INDEX IF EXISTS public.idx_lab_reservations_workspace_date;
CREATE INDEX idx_lab_reservations_workspace_date
  ON public.lab_reservations (workspace_id, data, horario_inicio)
  WHERE status IN ('ativa', 'pendente');

-- Técnicos criam solicitações pendentes; somente gestão pode criar já ativas.
DROP POLICY IF EXISTS lab_reservations_insert ON public.lab_reservations;
CREATE POLICY lab_reservations_insert
  ON public.lab_reservations FOR INSERT TO authenticated
  WITH CHECK (
    public.reservalab_workspace_enabled(workspace_id)
    AND created_by = auth.uid()
    AND (
      (status = 'pendente' AND (
        public.is_super_admin()
        OR public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.reserve')
      ))
      OR (status = 'ativa' AND (
        public.is_super_admin()
        OR public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.manage')
      ))
    )
  );

UPDATE public.lab_reservations r
SET
  created_by_name = COALESCE(NULLIF(btrim(p.name), ''), NULLIF(btrim(p.email), ''), 'Usuário'),
  created_by_avatar = NULLIF(btrim(p.avatar), '')
FROM public.profiles p
WHERE p.id = r.created_by
  AND (r.created_by_name IS NULL OR r.created_by_avatar IS DISTINCT FROM NULLIF(btrim(p.avatar), ''));

CREATE OR REPLACE FUNCTION public.set_lab_reservation_creator_snapshot()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT
      COALESCE(NULLIF(btrim(p.name), ''), NULLIF(btrim(p.email), ''), 'Usuário'),
      NULLIF(btrim(p.avatar), '')
    INTO NEW.created_by_name, NEW.created_by_avatar
    FROM public.profiles p
    WHERE p.id = NEW.created_by;

    NEW.created_by_name := COALESCE(NEW.created_by_name, 'Usuário');
  ELSE
    IF NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.created_by_name IS DISTINCT FROM OLD.created_by_name
       OR NEW.created_by_avatar IS DISTINCT FROM OLD.created_by_avatar THEN
      RAISE EXCEPTION 'lab_reservation_creator_snapshot_is_immutable'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.set_lab_reservation_creator_snapshot() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS a_lab_reservations_creator_snapshot ON public.lab_reservations;
CREATE TRIGGER a_lab_reservations_creator_snapshot
  BEFORE INSERT OR UPDATE ON public.lab_reservations
  FOR EACH ROW EXECUTE FUNCTION public.set_lab_reservation_creator_snapshot();

CREATE TABLE IF NOT EXISTS public.lab_reservation_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE RESTRICT,
  reservation_id uuid NOT NULL REFERENCES public.lab_reservations(id) ON DELETE RESTRICT,
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_name text NOT NULL,
  actor_avatar text,
  action text NOT NULL CHECK (action IN ('created', 'updated', 'cancelled', 'completed')),
  before_data jsonb,
  after_data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_lab_reservation_audit_reservation_created
  ON public.lab_reservation_audit (workspace_id, reservation_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_lab_reservations_decided_by
  ON public.lab_reservations (decided_by);
CREATE INDEX IF NOT EXISTS idx_lab_reservation_audit_reservation_id
  ON public.lab_reservation_audit (reservation_id);
CREATE INDEX IF NOT EXISTS idx_lab_reservation_audit_actor_id
  ON public.lab_reservation_audit (actor_id);

-- Técnico pode solicitar, mas não altera nem cancela reservas já registradas.
DROP POLICY IF EXISTS lab_reservations_update ON public.lab_reservations;
CREATE POLICY lab_reservations_update
  ON public.lab_reservations
  FOR UPDATE TO authenticated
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

ALTER TABLE public.lab_reservation_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lab_reservation_audit FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS lab_reservation_audit_select ON public.lab_reservation_audit;
CREATE POLICY lab_reservation_audit_select
  ON public.lab_reservation_audit
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.manage')
  );

REVOKE ALL ON public.lab_reservation_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.lab_reservation_audit TO authenticated;
GRANT ALL ON public.lab_reservation_audit TO service_role;

CREATE OR REPLACE FUNCTION public.record_lab_reservation_audit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_actor_name text := 'Sistema';
  v_actor_avatar text;
  v_action text;
  v_before jsonb;
  v_after jsonb;
BEGIN
  IF v_actor IS NOT NULL THEN
    SELECT COALESCE(NULLIF(btrim(p.name), ''), NULLIF(btrim(p.email), ''), 'Usuário'),
           NULLIF(btrim(p.avatar), '')
    INTO v_actor_name, v_actor_avatar
    FROM public.profiles p
    WHERE p.id = v_actor;
  END IF;

  v_after := jsonb_build_object(
    'professor', NEW.professor,
    'assunto', NEW.assunto,
    'finalidade', NEW.finalidade,
    'observacoes', NEW.observacoes,
    'alunos', NEW.alunos,
    'data', NEW.data,
    'horario_inicio', NEW.horario_inicio,
    'horario_fim', NEW.horario_fim,
    'labs', NEW.labs,
    'status', NEW.status,
    'rejection_reason', NEW.rejection_reason,
    'decided_by', NEW.decided_by,
    'decided_at', NEW.decided_at
  );

  IF TG_OP = 'INSERT' THEN
    v_action := 'created';
  ELSE
    v_before := jsonb_build_object(
      'professor', OLD.professor,
      'assunto', OLD.assunto,
      'finalidade', OLD.finalidade,
      'observacoes', OLD.observacoes,
      'alunos', OLD.alunos,
      'data', OLD.data,
      'horario_inicio', OLD.horario_inicio,
      'horario_fim', OLD.horario_fim,
      'labs', OLD.labs,
      'status', OLD.status,
      'rejection_reason', OLD.rejection_reason,
      'decided_by', OLD.decided_by,
      'decided_at', OLD.decided_at
    );
    v_action := CASE
      WHEN OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'cancelada' THEN 'cancelled'
      WHEN OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'concluida' THEN 'completed'
      ELSE 'updated'
    END;
  END IF;

  INSERT INTO public.lab_reservation_audit (
    workspace_id, reservation_id, actor_id, actor_name, actor_avatar,
    action, before_data, after_data
  ) VALUES (
    NEW.workspace_id, NEW.id, v_actor, COALESCE(v_actor_name, 'Usuário'),
    v_actor_avatar, v_action, v_before, v_after
  );

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.record_lab_reservation_audit() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS z_lab_reservations_audit ON public.lab_reservations;
CREATE TRIGGER z_lab_reservations_audit
  AFTER INSERT OR UPDATE ON public.lab_reservations
  FOR EACH ROW EXECUTE FUNCTION public.record_lab_reservation_audit();

COMMENT ON TABLE public.lab_reservation_audit IS
  'Trilha append-only de criação e alterações do ReservaLab; mantém snapshots do nome e avatar do autor para prestação de contas.';
COMMENT ON COLUMN public.lab_reservations.created_by_name IS
  'Snapshot imutável do nome de quem criou a reserva.';
COMMENT ON COLUMN public.lab_reservations.created_by_avatar IS
  'Snapshot imutável do avatar de quem criou a reserva.';

-- Decisão atômica do NSA: só solicitações pendentes podem ser aprovadas/rejeitadas.
CREATE OR REPLACE FUNCTION public.decide_lab_reservation(
  p_reservation_id uuid,
  p_approve boolean,
  p_rejection_reason text DEFAULT NULL
)
RETURNS public.lab_reservations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reservation public.lab_reservations;
  v_actor uuid := auth.uid();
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

  SELECT * INTO v_reservation
  FROM public.lab_reservations
  WHERE id = p_reservation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'lab_reservation_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT (
    public.is_super_admin()
    OR public.user_can_manage_lab_reservations(v_reservation.workspace_id, 'reservelab.lab.manage')
  ) THEN
    RAISE EXCEPTION 'lab_reservation_manage_forbidden' USING ERRCODE = '42501';
  END IF;
  IF v_reservation.status <> 'pendente' THEN
    RAISE EXCEPTION 'lab_reservation_not_pending' USING ERRCODE = '55000';
  END IF;

  UPDATE public.lab_reservations
  SET status = CASE WHEN p_approve THEN 'ativa' ELSE 'rejeitada' END,
      rejection_reason = CASE WHEN p_approve THEN NULL ELSE left(btrim(p_rejection_reason), 1000) END,
      decided_by = v_actor,
      decided_at = clock_timestamp()
  WHERE id = p_reservation_id
  RETURNING * INTO v_reservation;

  RETURN v_reservation;
END;
$$;

REVOKE ALL PRIVILEGES ON FUNCTION public.decide_lab_reservation(uuid, boolean, text) FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION public.decide_lab_reservation(uuid, boolean, text) FROM anon;
GRANT ALL PRIVILEGES ON FUNCTION public.decide_lab_reservation(uuid, boolean, text) TO authenticated;
GRANT ALL PRIVILEGES ON FUNCTION public.decide_lab_reservation(uuid, boolean, text) TO service_role;

COMMIT;
