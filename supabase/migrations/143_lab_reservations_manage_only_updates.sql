-- 143: somente Apoio Acadêmico/NSA e super admin podem alterar/cancelar reservas.
-- Técnicos mantêm INSERT de solicitações pendentes, mas não UPDATE nem em registros próprios.

BEGIN;

DROP POLICY IF EXISTS "lab_reservations_update" ON public.lab_reservations;
CREATE POLICY "lab_reservations_update"
  ON public.lab_reservations FOR UPDATE TO authenticated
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

COMMENT ON POLICY "lab_reservations_update" ON public.lab_reservations IS
  'Somente Apoio Acadêmico/NSA com reservelab.lab.manage ou super admin podem editar/cancelar reservas; técnicos não atualizam nem as próprias.';

COMMIT;
