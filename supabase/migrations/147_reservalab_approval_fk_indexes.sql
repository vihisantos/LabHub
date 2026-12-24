-- 147: cobertura dos novos relacionamentos de aprovação e pedidos públicos do ReservaLab.
-- Índices separados para FKs usadas em joins/limpeza; workspace_id já é coberto
-- pelo índice composto criado na migration 146.
BEGIN;

CREATE INDEX IF NOT EXISTS idx_lab_reservations_decided_by
  ON public.lab_reservations (decided_by)
  WHERE decided_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_lab_reservation_requests_decided_by
  ON public.lab_reservation_requests (decided_by)
  WHERE decided_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_lab_reservation_requests_reservation_id
  ON public.lab_reservation_requests (reservation_id)
  WHERE reservation_id IS NOT NULL;

COMMIT;
