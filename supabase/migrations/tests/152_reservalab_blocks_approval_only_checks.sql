-- Bloqueios de manutenção só podem nascer do fluxo transacional de aprovação.
DO $$
BEGIN
  IF has_table_privilege('authenticated', 'public.lab_reservation_blocks', 'INSERT')
     OR has_table_privilege('authenticated', 'public.lab_reservation_blocks', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.lab_reservation_blocks', 'DELETE') THEN
    RAISE EXCEPTION 'FAIL: authenticated não pode criar, alterar ou excluir bloqueios diretamente';
  END IF;
  IF NOT has_table_privilege('authenticated', 'public.lab_reservation_blocks', 'SELECT') THEN
    RAISE EXCEPTION 'FAIL: usuários da unidade precisam consultar eventos aprovados de manutenção';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public' AND tablename='lab_reservation_blocks'
      AND cmd IN ('INSERT','UPDATE','ALL')
  ) THEN
    RAISE EXCEPTION 'FAIL: não deve existir policy de escrita direta para bloqueios';
  END IF;
END $$;
