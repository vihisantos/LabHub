-- 124_security_drift_and_fk_indexes_checks.sql
-- Verificações pós-migration; transação inteira é revertida ao final.

BEGIN;

DO $$
DECLARE
  v_table text;
  v_function text;
  v_oid oid;
  v_policy_check text;
  v_uid uuid := gen_random_uuid();
  v_name text;
BEGIN
  -- [1] Tabelas internas: RLS ativo, sem policies de cliente, sem grants
  --     para PUBLIC/anon/authenticated; service_role preservado.
  FOREACH v_table IN ARRAY ARRAY[
    'public.workspace_backups',
    'public.workspace_audit_logs'
  ] LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass(v_table)) THEN
      RAISE EXCEPTION 'FAIL [1]: RLS desabilitado em %', v_table;
    END IF;

    IF EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = split_part(v_table, '.', 2)
    ) THEN
      RAISE EXCEPTION 'FAIL [1]: policy inesperada em %', v_table;
    END IF;

    IF has_table_privilege('anon', v_table, 'SELECT')
       OR has_table_privilege('anon', v_table, 'INSERT')
       OR has_table_privilege('anon', v_table, 'UPDATE')
       OR has_table_privilege('anon', v_table, 'DELETE')
       OR has_table_privilege('authenticated', v_table, 'SELECT')
       OR has_table_privilege('authenticated', v_table, 'INSERT')
       OR has_table_privilege('authenticated', v_table, 'UPDATE')
       OR has_table_privilege('authenticated', v_table, 'DELETE') THEN
      RAISE EXCEPTION 'FAIL [1]: privilégio de cliente permanece em %', v_table;
    END IF;

    IF NOT has_table_privilege('service_role', v_table, 'SELECT')
       OR NOT has_table_privilege('service_role', v_table, 'INSERT')
       OR NOT has_table_privilege('service_role', v_table, 'UPDATE')
       OR NOT has_table_privilege('service_role', v_table, 'DELETE') THEN
      RAISE EXCEPTION 'FAIL [1]: service_role perdeu acesso em %', v_table;
    END IF;
  END LOOP;

  -- [2] Signup trigger presente e apontando para a função correta.
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgrelid = 'auth.users'::regclass
      AND tgname = 'on_auth_user_created'
      AND tgfoid = 'public.handle_new_user()'::regprocedure
      AND NOT tgisinternal
      AND tgenabled <> 'D'
  ) THEN
    RAISE EXCEPTION 'FAIL [2]: trigger on_auth_user_created ausente/desabilitado/incorreto';
  END IF;

  -- [3] SECURITY DEFINER com search_path fixo e sem EXECUTE por clientes.
  SELECT oid INTO v_oid FROM pg_proc
  WHERE oid = 'public.handle_new_user()'::regprocedure;

  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = v_oid)
     OR NOT ('search_path=pg_catalog' = ANY(coalesce((SELECT proconfig FROM pg_proc WHERE oid=v_oid), ARRAY[]::text[]))) THEN
    RAISE EXCEPTION 'FAIL [3]: handle_new_user sem SECURITY DEFINER/search_path pg_catalog';
  END IF;

  IF has_function_privilege('anon', v_oid, 'EXECUTE')
     OR has_function_privilege('authenticated', v_oid, 'EXECUTE')
     OR NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL [3]: ACL inesperada em handle_new_user';
  END IF;

  -- [4] Funções de trigger não podem ser chamadas diretamente pela API.
  FOREACH v_function IN ARRAY ARRAY[
    'public.audit_memberships_change()',
    'public.audit_profiles_change()',
    'public.guard_profile_privileged_columns()',
    'public.patrimonio_apply_movement()',
    'public.patrimonio_asset_created_history()',
    'public.patrimonio_assets_create_guard()',
    'public.patrimonio_assets_guard()',
    'public.tv_event_device_guard()',
    'public.tv_schedule_day_guard()',
    'public.tv_schedule_event_guard()',
    'public.tv_schedule_target_guard()',
    'public.trg_memberships_manager_guard()',
    'public.trg_purge_workspace_ids()'
  ] LOOP
    v_oid := to_regprocedure(v_function);
    IF v_oid IS NULL THEN
      RAISE EXCEPTION 'FAIL [4]: função de trigger ausente: %', v_function;
    END IF;
    IF has_function_privilege('anon', v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'FAIL [4]: EXECUTE anon ainda permitido em %', v_function;
    END IF;

    IF v_function IN (
      'public.trg_memberships_manager_guard()',
      'public.trg_purge_workspace_ids()'
    ) THEN
      -- Grants autenticados são contratos explícitos das migrations 046/048.
      IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL [4]: grant authenticated explícito ausente em %', v_function;
      END IF;
      IF v_function = 'public.trg_purge_workspace_ids()'
         AND NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL [4]: grant service_role exigido pela migration 048 ausente';
      END IF;
    ELSIF has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'FAIL [4]: EXECUTE authenticated ainda permitido em %', v_function;
    END IF;
  END LOOP;

  -- [5] Exercício real do trigger: signup cria profile pending/viewer.
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_uid, 'migration-124-check@labhub.test', jsonb_build_object('name', 'Migration 124'));

  SELECT name INTO v_name FROM public.profiles WHERE id = v_uid;
  IF NOT FOUND OR v_name <> 'Migration 124'
     OR NOT EXISTS (
       SELECT 1 FROM public.profiles
       WHERE id = v_uid AND status = 'pending' AND role = 'viewer'
     ) THEN
    RAISE EXCEPTION 'FAIL [5]: signup não criou profile pending/viewer';
  END IF;

  -- [6] Constraint de status validada.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass
      AND conname = 'profiles_status_check'
      AND convalidated
  ) THEN
    RAISE EXCEPTION 'FAIL [6]: profiles_status_check continua NOT VALID';
  END IF;

  -- [7] Policy de INSERT usa initplan sem alterar a regra de ownership.
  SELECT with_check INTO v_policy_check
  FROM pg_policies
  WHERE schemaname = 'public'
    AND tablename = 'tv_music_requests'
    AND policyname = 'tv_music_requests_insert'
    AND cmd = 'INSERT';

  IF v_policy_check IS NULL OR v_policy_check NOT ILIKE '%SELECT auth.uid()%'
     OR v_policy_check NOT ILIKE '%requested_by%' THEN
    RAISE EXCEPTION 'FAIL [7]: policy tv_music_requests_insert sem initplan esperado: %', v_policy_check;
  END IF;

  -- [8] Nenhuma FK nos schemas de aplicação fica sem índice cobrindo o prefixo.
  SELECT string_agg(
    format('%I.%I(%s) -> %I.%I',
      ns.nspname, rel.relname,
      (SELECT string_agg(att.attname, ', ' ORDER BY key_col.ordinality)
       FROM unnest(c.conkey) WITH ORDINALITY AS key_col(attnum, ordinality)
       JOIN pg_attribute att ON att.attrelid = c.conrelid AND att.attnum = key_col.attnum),
      ref_ns.nspname, ref_rel.relname
    ),
    '; ' ORDER BY ns.nspname, rel.relname, c.conname
  )
  INTO v_policy_check
  FROM pg_constraint c
  JOIN pg_class rel ON rel.oid = c.conrelid
  JOIN pg_namespace ns ON ns.oid = rel.relnamespace
  JOIN pg_class ref_rel ON ref_rel.oid = c.confrelid
  JOIN pg_namespace ref_ns ON ref_ns.oid = ref_rel.relnamespace
  WHERE c.contype = 'f'
    AND c.connamespace IN (
      'public'::regnamespace,
      'stock'::regnamespace,
      'pcare'::regnamespace
    )
    AND NOT EXISTS (
      SELECT 1
      FROM pg_index i
      WHERE i.indrelid = c.conrelid
        AND i.indisvalid
        AND i.indisready
        AND i.indpred IS NULL
        AND i.indnkeyatts >= cardinality(c.conkey)
        AND ARRAY(
          SELECT i.indkey[g.pos]::smallint
          FROM generate_series(0, cardinality(c.conkey) - 1) g(pos)
        ) = c.conkey
    );

  IF v_policy_check IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL [8]: FK(s) sem índice de cobertura: %', v_policy_check;
  END IF;

  RAISE NOTICE 'OK: migration 124 security drift and FK index checks passed';
END
$$;

ROLLBACK;
