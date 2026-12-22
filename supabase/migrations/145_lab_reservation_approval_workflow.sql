-- 145: ReservaLab — evolução do fluxo de solicitação e aprovação.
-- Mantém 133 imutável e concentra aqui os estados pendentes/rejeitados e a
-- política de criação por técnico/gestão.
BEGIN;

ALTER TABLE public.lab_reservations
  ADD COLUMN IF NOT EXISTS rejection_reason text,
  ADD COLUMN IF NOT EXISTS decided_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS decided_at timestamptz;

ALTER TABLE public.lab_reservations
  ALTER COLUMN status SET DEFAULT 'pendente';

-- Preserva os estados legados e acrescenta os estados do fluxo de aprovação.
ALTER TABLE public.lab_reservations
  DROP CONSTRAINT IF EXISTS lab_reservations_status_check,
  ADD CONSTRAINT lab_reservations_status_check
    CHECK (status IN ('pendente', 'ativa', 'rejeitada', 'cancelada', 'concluida'));

-- Reforça a remoção da restrição estática criada em 133. A validação de
-- identificadores e quantidade é dinâmica e pertence ao trigger da migration 135.
ALTER TABLE public.lab_reservations
  DROP CONSTRAINT IF EXISTS lab_reservations_valid_labs;

DROP INDEX IF EXISTS public.idx_lab_reservations_workspace_date;
CREATE INDEX idx_lab_reservations_workspace_date
  ON public.lab_reservations (workspace_id, data, horario_inicio)
  WHERE status IN ('ativa', 'pendente');

-- Técnicos abrem solicitações pendentes. Somente Apoio Acadêmico/NSA (manage)
-- pode inserir reservas já ativas. A decisão final usa a RPC dedicada.
DROP POLICY IF EXISTS lab_reservations_insert ON public.lab_reservations;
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
