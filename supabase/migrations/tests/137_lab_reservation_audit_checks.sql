-- Contrato estrutural da autoria e da trilha append-only do ReservaLab.
DO $$
DECLARE
  v_rls boolean;
  v_creator_trigger boolean;
  v_audit_trigger boolean;
  v_select_policy boolean;
  v_decision_rpc boolean;
BEGIN
  IF to_regclass('public.lab_reservation_audit') IS NULL THEN
    RAISE EXCEPTION 'FAIL: lab_reservation_audit ausente';
  END IF;

  SELECT c.relrowsecurity AND c.relforcerowsecurity INTO v_rls
  FROM pg_class c
  WHERE c.oid = 'public.lab_reservation_audit'::regclass;
  IF NOT COALESCE(v_rls, false) THEN
    RAISE EXCEPTION 'FAIL: RLS/FORCE RLS ausente no histórico';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='lab_reservations'
      AND column_name='rejection_reason'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='lab_reservations'
      AND column_name='decided_by'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='lab_reservations'
      AND column_name='decided_at'
  ) THEN
    RAISE EXCEPTION 'FAIL: metadados de decisão da solicitação ausentes';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.lab_reservations'::regclass
      AND conname='lab_reservations_status_check'
      AND pg_get_constraintdef(oid) LIKE '%pendente%'
      AND pg_get_constraintdef(oid) LIKE '%rejeitada%'
  ) THEN
    RAISE EXCEPTION 'FAIL: constraint não aceita estados de solicitação';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='lab_reservations'
      AND column_name='created_by_name'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='lab_reservations'
      AND column_name='created_by_avatar'
  ) THEN
    RAISE EXCEPTION 'FAIL: snapshot do criador ausente';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid='public.lab_reservations'::regclass
      AND tgname='a_lab_reservations_creator_snapshot' AND NOT tgisinternal
  ) INTO v_creator_trigger;
  SELECT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid='public.lab_reservations'::regclass
      AND tgname='z_lab_reservations_audit' AND NOT tgisinternal
  ) INTO v_audit_trigger;
  IF NOT v_creator_trigger OR NOT v_audit_trigger THEN
    RAISE EXCEPTION 'FAIL: triggers de snapshot/auditoria ausentes';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public' AND tablename='lab_reservation_audit'
      AND policyname='lab_reservation_audit_select' AND cmd='SELECT'
  ) INTO v_select_policy;
  IF NOT v_select_policy THEN
    RAISE EXCEPTION 'FAIL: política de leitura do histórico ausente';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public' AND tablename='lab_reservations'
      AND policyname='lab_reservations_update'
      AND qual LIKE '%reservelab.lab.manage%'
      AND with_check LIKE '%reservelab.lab.manage%'
      AND qual NOT LIKE '%created_by%'
  ) THEN
    RAISE EXCEPTION 'FAIL: edição ainda permite técnico editar reserva própria';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_proc p
    WHERE p.oid = to_regprocedure('public.decide_lab_reservation(uuid,boolean,text)')
      AND p.prosecdef
      AND p.proconfig @> ARRAY['search_path=public']
  ) INTO v_decision_rpc;
  IF NOT v_decision_rpc THEN
    RAISE EXCEPTION 'FAIL: RPC de aprovação/rejeição precisa ser SECURITY DEFINER com search_path fixo';
  END IF;

  IF has_table_privilege('anon','public.lab_reservation_audit','SELECT')
     OR has_table_privilege('authenticated','public.lab_reservation_audit','INSERT')
     OR has_table_privilege('authenticated','public.lab_reservation_audit','UPDATE')
     OR has_table_privilege('authenticated','public.lab_reservation_audit','DELETE') THEN
    RAISE EXCEPTION 'FAIL: permissões diretas indevidas no histórico';
  END IF;
END $$;
