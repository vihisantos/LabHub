-- 140: auditoria append-only dos bloqueios de manutenção do ReservaLab.
-- A leitura fica restrita à gestão do workspace; escrita ocorre apenas pelo trigger.

BEGIN;

CREATE TABLE IF NOT EXISTS public.lab_reservation_block_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE RESTRICT,
  block_id uuid NOT NULL REFERENCES public.lab_reservation_blocks(id) ON DELETE RESTRICT,
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_name text NOT NULL,
  actor_avatar text,
  action text NOT NULL CHECK (action IN ('created', 'updated', 'cancelled')),
  before_data jsonb,
  after_data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_lab_reservation_block_audit_workspace_created
  ON public.lab_reservation_block_audit (workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lab_reservation_block_audit_actor_id
  ON public.lab_reservation_block_audit (actor_id);
CREATE INDEX IF NOT EXISTS idx_lab_reservation_block_audit_block_id
  ON public.lab_reservation_block_audit (block_id);

ALTER TABLE public.lab_reservation_block_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lab_reservation_block_audit FORCE ROW LEVEL SECURITY;

CREATE POLICY lab_reservation_block_audit_select
  ON public.lab_reservation_block_audit FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.manage')
  );

REVOKE ALL ON public.lab_reservation_block_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.lab_reservation_block_audit TO authenticated;
GRANT ALL ON public.lab_reservation_block_audit TO service_role;

CREATE OR REPLACE FUNCTION public.record_lab_reservation_block_audit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_actor_name text := 'Sistema';
  v_actor_avatar text;
  v_before jsonb;
  v_after jsonb;
  v_action text;
BEGIN
  IF v_actor IS NOT NULL THEN
    SELECT COALESCE(NULLIF(btrim(p.name), ''), NULLIF(btrim(p.email), ''), 'Usuário'),
           NULLIF(btrim(p.avatar), '')
    INTO v_actor_name, v_actor_avatar
    FROM public.profiles p
    WHERE p.id = v_actor;
  END IF;

  v_after := jsonb_build_object(
    'starts_on', NEW.starts_on,
    'ends_on', NEW.ends_on,
    'repeat_until', NEW.repeat_until,
    'repeat_days', NEW.repeat_days,
    'horario_inicio', NEW.horario_inicio,
    'horario_fim', NEW.horario_fim,
    'labs', NEW.labs,
    'reason', NEW.reason,
    'status', NEW.status
  );

  IF TG_OP = 'INSERT' THEN
    v_action := 'created';
  ELSE
    v_before := jsonb_build_object(
      'starts_on', OLD.starts_on,
      'ends_on', OLD.ends_on,
      'repeat_until', OLD.repeat_until,
      'repeat_days', OLD.repeat_days,
      'horario_inicio', OLD.horario_inicio,
      'horario_fim', OLD.horario_fim,
      'labs', OLD.labs,
      'reason', OLD.reason,
      'status', OLD.status
    );
    v_action := CASE
      WHEN OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'cancelada' THEN 'cancelled'
      ELSE 'updated'
    END;
  END IF;

  INSERT INTO public.lab_reservation_block_audit (
    workspace_id, block_id, actor_id, actor_name, actor_avatar,
    action, before_data, after_data
  ) VALUES (
    NEW.workspace_id, NEW.id, v_actor, COALESCE(v_actor_name, 'Usuário'),
    v_actor_avatar, v_action, v_before, v_after
  );

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.record_lab_reservation_block_audit() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER z_lab_reservation_blocks_audit
  AFTER INSERT OR UPDATE ON public.lab_reservation_blocks
  FOR EACH ROW EXECUTE FUNCTION public.record_lab_reservation_block_audit();

COMMENT ON TABLE public.lab_reservation_block_audit IS
  'Trilha append-only de criação, edição e cancelamento dos bloqueios de manutenção do ReservaLab.';

COMMIT;
