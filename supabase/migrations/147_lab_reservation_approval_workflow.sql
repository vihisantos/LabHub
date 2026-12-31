-- 147: ReservaLab — evolução do fluxo de solicitação e aprovação.
-- Mantém 133 imutável e concentra aqui os estados pendentes/rejeitados e a
-- política de criação por técnico/gestão.
BEGIN;

ALTER TABLE public.lab_reservations
  ADD COLUMN IF NOT EXISTS rejection_reason text,
  ADD COLUMN IF NOT EXISTS decided_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS decided_at timestamptz;

-- Reconcile the older staging constraint with the workflow defined by migration 133.
ALTER TABLE public.lab_reservations
  DROP CONSTRAINT IF EXISTS lab_reservations_status_check;
ALTER TABLE public.lab_reservations
  ADD CONSTRAINT lab_reservations_status_check
  CHECK (status IN ('pendente', 'ativa', 'rejeitada', 'cancelada', 'concluida'));

ALTER TABLE public.lab_reservations
  ALTER COLUMN status SET DEFAULT 'pendente';

DROP INDEX IF EXISTS public.idx_lab_reservations_workspace_date;
CREATE INDEX idx_lab_reservations_workspace_date
  ON public.lab_reservations (workspace_id, data, horario_inicio)
  WHERE status IN ('ativa', 'pendente');

-- Técnicos abrem solicitações pendentes. Somente Apoio Acadêmico/NSA (manage)
-- pode inserir reservas já ativas. A decisão final usa a RPC dedicada.
DROP POLICY IF EXISTS "lab_reservations_insert" ON public.lab_reservations;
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

COMMIT;
