-- 125_revoke_anon_tv_security_definers_checks.sql
-- Verifica que o acesso anon foi fechado sem quebrar os contratos authenticated.

BEGIN;

DO $$
DECLARE
  v_signature text;
  v_oid oid;
  v_config text[];
BEGIN
  FOREACH v_signature IN ARRAY ARRAY[
    'public.can_access_tv_workspace(uuid)',
    'public.tv_can_manage_workspace(uuid)',
    'public.tv_device_owned(uuid)',
    'public.tv_schedule_delete(uuid)',
    'public.tv_schedule_upsert(uuid,uuid,date,date,text,text,uuid[],date[],boolean,integer,uuid)'
  ] LOOP
    v_oid := to_regprocedure(v_signature);
    IF v_oid IS NULL THEN
      RAISE EXCEPTION 'FAIL [125]: função ausente: %', v_signature;
    END IF;

    IF has_function_privilege('anon', v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'FAIL [125]: anon ainda pode executar %', v_signature;
    END IF;

    IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE')
       OR NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'FAIL [125]: grants authenticated/service_role ausentes em %', v_signature;
    END IF;

    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = v_oid) THEN
      RAISE EXCEPTION 'FAIL [125]: SECURITY DEFINER inesperadamente alterado em %', v_signature;
    END IF;

    SELECT proconfig INTO v_config FROM pg_proc WHERE oid = v_oid;
    IF v_config IS NULL OR NOT EXISTS (
      SELECT 1 FROM unnest(v_config) setting WHERE setting LIKE 'search_path=%'
    ) THEN
      RAISE EXCEPTION 'FAIL [125]: search_path não está fixado em %', v_signature;
    END IF;
  END LOOP;

  RAISE NOTICE 'OK: migration 125 TV SECURITY DEFINER ACL checks passed';
END
$$;

ROLLBACK;
