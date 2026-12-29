-- 152: somente a RPC de aprovação cria ou altera bloqueios de manutenção.
-- Usuários autenticados apenas consultam os eventos já aprovados.
BEGIN;

DROP POLICY IF EXISTS lab_reservation_blocks_insert ON public.lab_reservation_blocks;
DROP POLICY IF EXISTS lab_reservation_blocks_update ON public.lab_reservation_blocks;

REVOKE INSERT, UPDATE, DELETE ON public.lab_reservation_blocks FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.lab_reservation_blocks TO authenticated;
GRANT ALL ON public.lab_reservation_blocks TO service_role;

COMMENT ON TABLE public.lab_reservation_blocks IS
  'Eventos aprovados de manutenção do ReservaLab. Criação/alteração por fluxo transacional de aprovação; authenticated possui somente leitura.';

COMMIT;
