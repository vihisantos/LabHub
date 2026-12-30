-- 153: índices completos para todas as FKs do fluxo de manutenção.
-- Mantém a correção também nos bancos onde a migration 150 já havia sido aplicada.
BEGIN;

CREATE INDEX IF NOT EXISTS idx_lab_reservation_maintenance_workspace
  ON public.lab_reservation_maintenance_requests (workspace_id);
CREATE INDEX IF NOT EXISTS idx_lab_reservation_maintenance_reviewed_by
  ON public.lab_reservation_maintenance_requests (reviewed_by);
CREATE INDEX IF NOT EXISTS idx_lab_reservation_maintenance_created_block
  ON public.lab_reservation_maintenance_requests (created_block_id);

COMMIT;
