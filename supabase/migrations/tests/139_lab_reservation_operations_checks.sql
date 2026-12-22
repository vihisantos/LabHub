-- Contrato estrutural de recorrência, manutenção e lista de espera.
DO $$
DECLARE
  v_blocks_rls boolean;
  v_waitlist_rls boolean;
  v_series_rpc boolean;
  v_cancel_rpc boolean;
  v_block_guard boolean;
  v_release_trigger boolean;
  v_block_release_trigger boolean;
  v_conflict_def text;
  v_waitlist_release_def text;
  v_block_release_def text;
  v_block_release_trigger_def text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='lab_reservations'
      AND column_name='recurrence_group_id'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='lab_reservations'
      AND column_name='recurrence_rule'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='lab_reservations'
      AND column_name='recurrence_until'
  ) THEN
    RAISE EXCEPTION 'FAIL: metadados de recorrência ausentes';
  END IF;

  IF to_regclass('public.lab_reservation_blocks') IS NULL
     OR to_regclass('public.lab_reservation_waitlist') IS NULL THEN
    RAISE EXCEPTION 'FAIL: tabelas de manutenção/lista de espera ausentes';
  END IF;

  SELECT c.relrowsecurity AND c.relforcerowsecurity INTO v_blocks_rls
  FROM pg_class c WHERE c.oid='public.lab_reservation_blocks'::regclass;
  SELECT c.relrowsecurity AND c.relforcerowsecurity INTO v_waitlist_rls
  FROM pg_class c WHERE c.oid='public.lab_reservation_waitlist'::regclass;
  IF NOT COALESCE(v_blocks_rls, false) OR NOT COALESCE(v_waitlist_rls, false) THEN
    RAISE EXCEPTION 'FAIL: RLS/FORCE RLS ausente em manutenção ou lista de espera';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname='supabase_realtime' AND schemaname='public'
      AND tablename='lab_reservation_blocks'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname='supabase_realtime' AND schemaname='public'
      AND tablename='lab_reservation_waitlist'
  ) THEN
    RAISE EXCEPTION 'FAIL: manutenção/lista de espera fora da publicação Realtime';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid='public.lab_reservation_blocks'::regclass
      AND tgname='trg_guard_lab_reservation_block' AND NOT tgisinternal
  ) INTO v_block_guard;
  SELECT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid='public.lab_reservations'::regclass
      AND tgname='trg_notify_lab_waitlist_on_release' AND NOT tgisinternal
  ) INTO v_release_trigger;
  SELECT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid='public.lab_reservation_blocks'::regclass
      AND tgname='trg_notify_lab_waitlist_on_block_release' AND NOT tgisinternal
  ) INTO v_block_release_trigger;
  SELECT pg_get_triggerdef(oid) INTO v_block_release_trigger_def
  FROM pg_trigger
  WHERE tgrelid='public.lab_reservation_blocks'::regclass
    AND tgname='trg_notify_lab_waitlist_on_block_release'
    AND NOT tgisinternal;
  IF v_block_release_trigger_def NOT LIKE '%repeat_until%'
     OR v_block_release_trigger_def NOT LIKE '%repeat_days%'
     OR v_block_release_trigger_def NOT LIKE '%horario_inicio%'
     OR v_block_release_trigger_def NOT LIKE '%labs%' THEN
    RAISE EXCEPTION 'FAIL: edição de manutenção não dispara revalidação da lista de espera';
  END IF;

  SELECT pg_get_functiondef('public.notify_lab_waitlist_on_release()'::regprocedure)
    INTO v_waitlist_release_def;
  SELECT pg_get_functiondef('public.notify_lab_waitlist_on_block_release()'::regprocedure)
    INTO v_block_release_def;
  IF v_waitlist_release_def NOT LIKE '%audience%'
     OR v_waitlist_release_def NOT LIKE '%waitlist_id%'
     OR v_waitlist_release_def NOT LIKE '%min_level%'
     OR v_block_release_def NOT LIKE '%audience%'
     OR v_block_release_def NOT LIKE '%waitlist_id%'
     OR v_block_release_def NOT LIKE '%min_level%'
     OR v_block_release_def NOT LIKE '%OLD.starts_on%'
     OR v_block_release_def NOT LIKE '%NEW.starts_on%' THEN
    RAISE EXCEPTION 'FAIL: notificações da lista de espera não são direcionadas/revalidáveis';
  END IF;

  IF NOT v_block_guard OR NOT v_release_trigger OR NOT v_block_release_trigger THEN
    RAISE EXCEPTION 'FAIL: triggers de conflito de manutenção/liberação de espera ausentes';
  END IF;

  SELECT pg_get_functiondef(p.oid) INTO v_conflict_def
  FROM pg_proc p
  WHERE p.oid='public.guard_lab_reservation_conflict()'::regprocedure;
  IF v_conflict_def IS NULL OR v_conflict_def NOT LIKE '%lab_reservation_blocks%'
     OR v_conflict_def NOT LIKE '%lab_reservation_maintenance_block%' THEN
    RAISE EXCEPTION 'FAIL: reservas não validam bloqueios de manutenção';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_proc p
    WHERE p.oid='public.create_lab_reservation_series(uuid,jsonb,jsonb)'::regprocedure
      AND p.prosecdef AND p.proconfig @> ARRAY['search_path=public']
  ) INTO v_series_rpc;
  SELECT EXISTS (
    SELECT 1 FROM pg_proc p
    WHERE p.oid='public.cancel_lab_waitlist_entry(uuid)'::regprocedure
      AND p.prosecdef AND p.proconfig @> ARRAY['search_path=public']
  ) INTO v_cancel_rpc;
  IF NOT v_series_rpc OR NOT v_cancel_rpc THEN
    RAISE EXCEPTION 'FAIL: RPCs de série/cancelamento da lista de espera não são seguros';
  END IF;

  IF has_table_privilege('anon','public.lab_reservation_blocks','SELECT')
     OR has_table_privilege('anon','public.lab_reservation_waitlist','SELECT')
     OR has_table_privilege('authenticated','public.lab_reservation_waitlist','UPDATE')
     OR has_table_privilege('authenticated','public.lab_reservation_waitlist','DELETE') THEN
    RAISE EXCEPTION 'FAIL: grants diretos indevidos em manutenção/lista de espera';
  END IF;
END $$;
