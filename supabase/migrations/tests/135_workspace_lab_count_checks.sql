-- 135_workspace_lab_count_checks.sql
-- Confere configuração por campus e validação dos identificadores de laboratório.
DO $$
DECLARE
  v_ws uuid;
  v_profile uuid;
  v_user_email text := 'ci-lab-count-' || gen_random_uuid()::text || '@labhub.test';
  v_reservation uuid;
  v_count integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'workspaces'
      AND column_name = 'lab_count' AND is_nullable = 'NO'
  ) THEN
    RAISE EXCEPTION 'FAIL: workspaces.lab_count deve existir e ser NOT NULL';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.lab_reservations'::regclass
      AND tgname = 'trg_validate_workspace_lab_reservation_labs'
      AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'FAIL: trigger de validação de laboratórios por workspace ausente';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.lab_reservations'::regclass
      AND conname = 'lab_reservations_valid_labs'
      AND (pg_get_constraintdef(oid) LIKE '%LAB01%'
        OR pg_get_constraintdef(oid) LIKE '%LAB02%')
  ) THEN
    RAISE EXCEPTION 'FAIL: constraint de labs ainda contém IDs fixos';
  END IF;

  v_profile := gen_random_uuid();
  INSERT INTO auth.users (id, instance_id, aud, role, email, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, is_sso_user,
                          is_anonymous, created_at, updated_at)
  VALUES (v_profile, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          v_user_email, now(), '{"provider":"email","providers":["email"]}'::jsonb,
          '{"name":"CI Lab Count"}'::jsonb, false, false, now(), now());

  INSERT INTO public.workspaces (name, slug, lab_count)
  VALUES ('CI Workspace Four Labs', 'ci-workspace-four-labs-' || gen_random_uuid()::text, 4)
  RETURNING id INTO v_ws;

  SELECT lab_count INTO v_count FROM public.workspaces WHERE id = v_ws;
  IF v_count <> 4 THEN
    RAISE EXCEPTION 'FAIL: workspace deve persistir quatro laboratórios (encontrado %)', v_count;
  END IF;

  INSERT INTO public.lab_reservations
    (workspace_id, created_by, professor, assunto, finalidade, data,
     horario_inicio, horario_fim, labs)
  VALUES
    (v_ws, v_profile, 'CI Professor', 'Uso do quarto laboratório', 'Teste de configuração por campus',
     current_date + 2, time '09:00', time '10:00', ARRAY['LAB04'])
  RETURNING id INTO v_reservation;

  BEGIN
    INSERT INTO public.lab_reservations
      (workspace_id, created_by, professor, assunto, finalidade, data,
       horario_inicio, horario_fim, labs)
    VALUES
      (v_ws, v_profile, 'CI Professor', 'Laboratório inexistente', 'Deve ser rejeitado',
       current_date + 2, time '10:00', time '11:00', ARRAY['LAB05']);
    RAISE EXCEPTION 'FAIL: LAB05 foi aceito em campus configurado com quatro laboratórios';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'lab_reservation_lab_not_configured' THEN
      RAISE;
    END IF;
  END;

  BEGIN
    UPDATE public.workspaces SET lab_count = 2 WHERE id = v_ws;
    RAISE EXCEPTION 'FAIL: redução abaixo de laboratórios com reservas ativas foi aceita';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'lab_reservation_count_below_active_reservations' THEN
      RAISE;
    END IF;
  END;

  DELETE FROM public.notification_outbox WHERE payload->>'workspace_id' = v_ws::text;
  DELETE FROM public.app_notifications WHERE workspace_id = v_ws;
  DELETE FROM public.lab_reservation_audit WHERE workspace_id = v_ws;
  DELETE FROM public.lab_reservations WHERE id = v_reservation;

  BEGIN
    UPDATE public.workspaces SET lab_count = 0 WHERE id = v_ws;
    RAISE EXCEPTION 'FAIL: lab_count zero foi aceito';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE '%workspaces_lab_count_range%' THEN
      RAISE;
    END IF;
  END;

  DELETE FROM public.app_audit_logs WHERE workspace_id = v_ws;
  DELETE FROM public.workspaces WHERE id = v_ws;
  DELETE FROM auth.users WHERE id = v_profile;

  RAISE NOTICE 'OK: 135 workspace lab_count supports campus-specific laboratory inventory';
END $$;
