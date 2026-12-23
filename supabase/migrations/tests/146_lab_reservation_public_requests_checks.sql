-- Contratos de segurança e fluxo da migration 146.
DO $$
DECLARE
  v_rls boolean;
  v_force_rls boolean;
  v_return_type regtype;
BEGIN
  SELECT c.relrowsecurity, c.relforcerowsecurity
    INTO v_rls, v_force_rls
  FROM pg_class c
  WHERE c.oid = 'public.lab_reservation_requests'::regclass;
  IF NOT COALESCE(v_rls, false) OR NOT COALESCE(v_force_rls, false) THEN
    RAISE EXCEPTION 'FAIL: lab_reservation_requests precisa de RLS habilitado e forçado';
  END IF;

  IF has_table_privilege('anon', 'public.lab_reservation_requests', 'SELECT')
     OR has_table_privilege('anon', 'public.lab_reservation_requests', 'INSERT') THEN
    RAISE EXCEPTION 'FAIL: anon não pode consultar nem inserir diretamente solicitações';
  END IF;
  IF has_table_privilege('authenticated', 'public.lab_reservation_requests', 'INSERT')
     OR has_table_privilege('authenticated', 'public.lab_reservation_requests', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.lab_reservation_requests', 'DELETE') THEN
    RAISE EXCEPTION 'FAIL: authenticated só pode ler solicitações autorizadas; decisões usam RPC';
  END IF;
  IF NOT has_table_privilege('authenticated', 'public.lab_reservation_requests', 'SELECT') THEN
    RAISE EXCEPTION 'FAIL: NSA precisa consultar solicitações da unidade via RLS';
  END IF;

  SELECT p.prorettype::regtype INTO v_return_type
  FROM pg_proc p
  WHERE p.oid = to_regprocedure('public.decide_lab_reservation_request(uuid,boolean,text)');
  IF v_return_type IS DISTINCT FROM 'jsonb'::regtype THEN
    RAISE EXCEPTION 'FAIL: RPC deve retornar projeção sem tracking_token_hash';
  END IF;
  IF has_function_privilege('anon', 'public.decide_lab_reservation_request(uuid,boolean,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: anon não pode decidir solicitações';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.decide_lab_reservation_request(uuid,boolean,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: NSA autenticado precisa executar a decisão';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public'
      AND tablename = 'lab_reservation_requests'
  ) THEN
    RAISE EXCEPTION 'FAIL: solicitações precisam publicar eventos Realtime';
  END IF;
END $$;
