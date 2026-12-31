-- Valida habilitação e remove todos os fixtures criados pelo teste 133.
SELECT set_config('request.jwt.claim.sub', (SELECT user_id::text FROM public.ci_reservalab_gate_fixture), false);
DO $$
DECLARE
  v_ws uuid;
  v_uid uuid;
  v_uid_adm uuid;
  v_uid_vis uuid;
BEGIN
  SELECT workspace_id, user_id, admin_user_id, viewer_user_id
  INTO v_ws, v_uid, v_uid_adm, v_uid_vis
  FROM public.ci_reservalab_gate_fixture;
  IF NOT public.reservalab_workspace_enabled(v_ws) THEN
    RAISE EXCEPTION 'FAIL: módulo ReservaLab habilitado foi tratado como desabilitado';
  END IF;
  DELETE FROM public.notification_outbox WHERE payload->>'workspace_id' = v_ws::text;
  DELETE FROM public.app_notifications WHERE workspace_id = v_ws;
  DELETE FROM public.lab_reservation_audit WHERE workspace_id = v_ws;
  DELETE FROM public.lab_reservations WHERE workspace_id = v_ws;
  DELETE FROM public.memberships WHERE workspace_id = v_ws;
  DELETE FROM auth.users WHERE id IN (v_uid, v_uid_adm, v_uid_vis);
  DELETE FROM public.app_audit_logs WHERE workspace_id = v_ws;
  DELETE FROM public.workspaces WHERE id = v_ws;
END $$;
DROP TABLE public.ci_reservalab_gate_fixture;
