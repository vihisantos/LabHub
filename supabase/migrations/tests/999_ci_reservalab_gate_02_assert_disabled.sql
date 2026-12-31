-- Nova conexão/consulta após o UPDATE anterior.
SELECT set_config('request.jwt.claim.sub', (SELECT user_id::text FROM public.ci_reservalab_gate_fixture), false);
DO $$
DECLARE v_ws uuid;
BEGIN
  SELECT workspace_id INTO v_ws FROM public.ci_reservalab_gate_fixture;
  IF public.reservalab_workspace_enabled(v_ws) THEN
    RAISE EXCEPTION 'FAIL: módulo ReservaLab desabilitado foi tratado como habilitado';
  END IF;
END $$;
