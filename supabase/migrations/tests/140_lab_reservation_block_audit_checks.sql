DO $$
DECLARE
  v_trigger boolean;
  v_policy boolean;
  v_rls boolean;
BEGIN
  IF to_regclass('public.lab_reservation_block_audit') IS NULL THEN
    RAISE EXCEPTION 'FAIL: tabela de auditoria de manutenção ausente';
  END IF;

  SELECT relrowsecurity AND relforcerowsecurity
    INTO v_rls
  FROM pg_class
  WHERE oid = 'public.lab_reservation_block_audit'::regclass;
  IF NOT COALESCE(v_rls, false) THEN
    RAISE EXCEPTION 'FAIL: RLS/FORCE RLS ausentes na auditoria de manutenção';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_policy
    WHERE polrelid = 'public.lab_reservation_block_audit'::regclass
      AND polname = 'lab_reservation_block_audit_select'
  ) INTO v_policy;
  IF NOT v_policy THEN
    RAISE EXCEPTION 'FAIL: política de leitura da auditoria de manutenção ausente';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.lab_reservation_blocks'::regclass
      AND tgname = 'z_lab_reservation_blocks_audit'
      AND NOT tgisinternal
  ) INTO v_trigger;
  IF NOT v_trigger THEN
    RAISE EXCEPTION 'FAIL: trigger de auditoria de manutenção ausente';
  END IF;

  IF has_table_privilege('authenticated', 'public.lab_reservation_block_audit', 'INSERT')
     OR has_table_privilege('authenticated', 'public.lab_reservation_block_audit', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.lab_reservation_block_audit', 'DELETE') THEN
    RAISE EXCEPTION 'FAIL: authenticated recebeu escrita direta na auditoria de manutenção';
  END IF;
END $$;
