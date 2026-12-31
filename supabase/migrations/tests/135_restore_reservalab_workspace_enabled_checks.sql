-- Verifica a migration 135: função restaurada, SECURITY DEFINER e grants restritos.
DO $$
DECLARE
  v_oid oid;
  v_security_definer boolean;
  v_config text[];
BEGIN
  SELECT p.oid, p.prosecdef, p.proconfig
    INTO v_oid, v_security_definer, v_config
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'reservalab_workspace_enabled'
    AND pg_get_function_identity_arguments(p.oid) = 'ws_id uuid';

  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'reservalab_workspace_enabled(uuid) ausente';
  END IF;
  IF NOT v_security_definer THEN
    RAISE EXCEPTION 'reservalab_workspace_enabled precisa ser SECURITY DEFINER';
  END IF;
  IF NOT ('search_path=public' = ANY(COALESCE(v_config, ARRAY[]::text[]))) THEN
    RAISE EXCEPTION 'reservalab_workspace_enabled precisa fixar search_path=public';
  END IF;
  IF has_function_privilege('anon', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'anon não pode executar reservalab_workspace_enabled';
  END IF;
  IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'authenticated precisa executar reservalab_workspace_enabled';
  END IF;

  RAISE NOTICE 'OK: migration 135 restaurou reservalab_workspace_enabled com grants corretos';
END $$;
