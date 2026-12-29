-- 133_lab_reservations_checks.sql
-- Contrato estrutural, RBAC e concorrência das reservas de laboratório.
CREATE TEMP TABLE ci_reservalab_gate_fixture (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL
) ON COMMIT PRESERVE ROWS;

DO $$
DECLARE
  v_tec uuid;
  v_adm uuid;
  v_vis uuid;
  v_apoio uuid;
  v_ws uuid;
  v_uid uuid := gen_random_uuid();
  v_uid_adm uuid := gen_random_uuid();
  v_uid_vis uuid := gen_random_uuid();
  v_email text := 'ci-lab-reservations-' || gen_random_uuid()::text || '@labhub.test';
  v_email_adm text := 'ci-lab-reservations-adm-' || gen_random_uuid()::text || '@labhub.test';
  v_email_vis text := 'ci-lab-reservations-vis-' || gen_random_uuid()::text || '@labhub.test';
  v_tec_membership uuid;
  v_vis_membership uuid;
  v_conflict boolean := false;
  v_pending_conflict boolean := false;
  v_immutable boolean := false;
  v_count integer;
  v_def text;
  v_update_policy text;
  v_lab1_id uuid;
  v_lab2_id uuid;
  v_lab3_id uuid;
BEGIN
  -- 1. Estrutura, RLS, grants e trigger.
  IF to_regclass('public.lab_reservations') IS NULL THEN
    RAISE EXCEPTION 'FAIL: public.lab_reservations ausente';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'lab_reservations' AND c.relrowsecurity AND c.relforcerowsecurity
  ) THEN
    RAISE EXCEPTION 'FAIL: RLS precisa estar habilitada em lab_reservations';
  END IF;

  IF has_table_privilege('anon', 'public.lab_reservations', 'SELECT')
     OR has_table_privilege('anon', 'public.lab_reservations', 'INSERT')
     OR has_table_privilege('authenticated', 'public.lab_reservations', 'DELETE')
     OR has_table_privilege('authenticated', 'public.lab_reservations', 'TRUNCATE') THEN
    RAISE EXCEPTION 'FAIL: acesso anon ou DELETE físico indevido em lab_reservations';
  END IF;

  SELECT count(*) INTO v_count
  FROM pg_policies
  WHERE schemaname = 'public' AND tablename = 'lab_reservations'
    AND policyname IN ('lab_reservations_select', 'lab_reservations_insert', 'lab_reservations_update');
  IF v_count <> 3 THEN
    RAISE EXCEPTION 'FAIL: esperadas 3 policies de lab_reservations (encontradas %)', v_count;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'lab_reservations'
      AND policyname = 'lab_reservations_insert'
      AND with_check LIKE '%status = ''pendente''%'
  ) THEN
    RAISE EXCEPTION 'FAIL: INSERT deve criar solicitação pendente';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
    WHERE p.oid = 'public.reservalab_workspace_enabled(uuid)'::regprocedure
      AND p.prosecdef
      AND p.proconfig @> ARRAY['search_path=public']
  ) THEN
    RAISE EXCEPTION 'FAIL: helper de módulo habilitado precisa ser SECURITY DEFINER com search_path fixo';
  END IF;

  SELECT count(*) INTO v_count
  FROM pg_policies
  WHERE schemaname = 'public' AND tablename = 'lab_reservations'
    AND (coalesce(qual, '') || coalesce(with_check, '')) LIKE '%reservalab_workspace_enabled%';
  IF v_count <> 3 THEN
    RAISE EXCEPTION 'FAIL: as três policies devem respeitar o módulo desabilitado no workspace';
  END IF;

  SELECT coalesce(qual, '') || ' ' || coalesce(with_check, '')
  INTO v_update_policy
  FROM pg_policies
  WHERE schemaname = 'public' AND tablename = 'lab_reservations'
    AND policyname = 'lab_reservations_update';
  IF v_update_policy NOT LIKE '%reservelab.lab.manage%'
     OR v_update_policy LIKE '%created_by%'
     OR v_update_policy LIKE '%reservelab.lab.reserve%' THEN
    RAISE EXCEPTION 'FAIL: UPDATE deve ser restrito a Apoio Acadêmico/ADM com manage';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.lab_reservations'::regclass
      AND tgname = 'trg_guard_lab_reservation_conflict'
      AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'FAIL: trigger de conflito de horário ausente';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.lab_reservations'::regclass
      AND tgname = 'trg_lab_reservation_notification_outbox'
      AND NOT tgisinternal
  ) OR to_regprocedure('public.notification_create_with_outbox(jsonb,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'FAIL: trigger de notificação transacional ausente';
  END IF;

  SELECT pg_get_functiondef(p.oid) INTO v_def
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'user_can_manage_lab_reservations'
    AND p.proconfig @> ARRAY['search_path=public'];
  IF v_def IS NULL OR v_def NOT LIKE '%membership_overrides%'
     OR v_def NOT LIKE '%role_permissions%' THEN
    RAISE EXCEPTION 'FAIL: helper RBAC precisa respeitar overrides, role_permissions e search_path fixo';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.role_routine_grants
    WHERE specific_schema = 'public'
      AND routine_name = 'user_can_manage_lab_reservations'
      AND grantee IN ('PUBLIC', 'anon')
      AND privilege_type = 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'FAIL: helper RBAC não pode ser executável por PUBLIC/anon';
  END IF;

  SELECT id INTO v_tec FROM public.roles WHERE slug = 'tec' AND workspace_id IS NULL;
  SELECT id INTO v_adm FROM public.roles WHERE slug = 'adm' AND workspace_id IS NULL;
  SELECT id INTO v_vis FROM public.roles WHERE slug = 'vis' AND workspace_id IS NULL;
  SELECT id INTO v_apoio FROM public.roles WHERE slug = 'apoio_academico' AND workspace_id IS NULL;
  IF v_tec IS NULL OR v_adm IS NULL OR v_vis IS NULL OR v_apoio IS NULL THEN
    RAISE EXCEPTION 'FAIL: roles globais tec/adm/vis/apoio_academico ausentes';
  END IF;

  SELECT count(*) INTO v_count
  FROM public.role_permissions rp
  JOIN public.roles r ON r.id = rp.role_id
  WHERE rp.action IN ('reservelab.lab.reserve', 'reservelab.lab.manage')
    AND rp.scope = 'workspace'
    AND (
      (r.slug = 'tec' AND rp.action = 'reservelab.lab.reserve')
      OR (r.slug = 'adm' AND rp.action = 'reservelab.lab.manage')
      OR (r.slug = 'apoio_academico' AND rp.action = 'reservelab.lab.manage')
    );
  IF v_count <> 3 THEN
    RAISE EXCEPTION 'FAIL: grants esperados tec(reserve), adm(manage) e apoio_academico(manage) ausentes/incompletos';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.role_permissions rp
    JOIN public.roles r ON r.id = rp.role_id
    WHERE rp.action IN ('reservelab.lab.reserve', 'reservelab.lab.manage')
      AND NOT (
        (r.slug = 'tec' AND rp.action = 'reservelab.lab.reserve')
        OR (r.slug = 'adm' AND rp.action = 'reservelab.lab.manage')
        OR (r.slug = 'apoio_academico' AND rp.action = 'reservelab.lab.manage')
      )
  ) THEN
    RAISE EXCEPTION 'FAIL: Actions de reserva de laboratório vazaram para outros cargos';
  END IF;

  -- 2. Fixtures reais: auth.users -> profiles -> memberships.
  INSERT INTO public.workspaces (name, slug)
  VALUES ('CI Lab Reservations', 'ci-lab-reservations-' || gen_random_uuid()::text)
  RETURNING id INTO v_ws;

  INSERT INTO auth.users (id, instance_id, aud, role, email, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, is_sso_user,
                          is_anonymous, created_at, updated_at)
  VALUES
    (v_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     v_email, now(), '{"provider":"email","providers":["email"]}'::jsonb,
     '{"name":"CI Lab Tech"}'::jsonb, false, false, now(), now()),
    (v_uid_adm, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     v_email_adm, now(), '{"provider":"email","providers":["email"]}'::jsonb,
     '{"name":"CI Lab Admin"}'::jsonb, false, false, now(), now()),
    (v_uid_vis, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     v_email_vis, now(), '{"provider":"email","providers":["email"]}'::jsonb,
     '{"name":"CI Lab Viewer"}'::jsonb, false, false, now(), now())
  ON CONFLICT (id) DO NOTHING;

  PERFORM set_config('request.jwt.claim.sub', '', true);
  UPDATE public.profiles SET status = 'active'
  WHERE id IN (v_uid, v_uid_adm, v_uid_vis);

  INSERT INTO public.memberships (profile_id, workspace_id, role_id, status)
  VALUES
    (v_uid, v_ws, v_tec, 'active'),
    (v_uid_adm, v_ws, v_adm, 'active'),
    (v_uid_vis, v_ws, v_vis, 'active')
  ON CONFLICT (profile_id, workspace_id) DO UPDATE
    SET role_id = EXCLUDED.role_id, status = 'active';

  SELECT id INTO v_tec_membership
  FROM public.memberships WHERE profile_id = v_uid AND workspace_id = v_ws;
  SELECT id INTO v_vis_membership
  FROM public.memberships WHERE profile_id = v_uid_vis AND workspace_id = v_ws;

  -- Persist fixture identity for independent top-level feature-gate statements.
  INSERT INTO ci_reservalab_gate_fixture (workspace_id, user_id)
  VALUES (v_ws, v_uid);

  UPDATE public.workspaces
  SET disabled_apps = '[]'::jsonb
  WHERE id = v_ws;

  -- 3. RBAC: Técnico solicita; Apoio Acadêmico/NSA e ADM gerenciam as reservas.
  PERFORM set_config('request.jwt.claim.sub', v_uid::text, true);
  IF NOT public.user_can_manage_lab_reservations(v_ws, 'reservelab.lab.reserve')
     OR public.user_can_manage_lab_reservations(v_ws, 'reservelab.lab.manage') THEN
    RAISE EXCEPTION 'FAIL: tec deve reservar, sem Action de gestão global';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', v_uid_adm::text, true);
  IF public.user_can_manage_lab_reservations(v_ws, 'reservelab.lab.reserve')
     OR NOT public.user_can_manage_lab_reservations(v_ws, 'reservelab.lab.manage') THEN
    RAISE EXCEPTION 'FAIL: adm deve administrar, mas não receber a Action reserve';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', v_uid_vis::text, true);
  IF public.user_can_manage_lab_reservations(v_ws, 'reservelab.lab.reserve')
     OR public.user_can_manage_lab_reservations(v_ws, 'reservelab.lab.manage') THEN
    RAISE EXCEPTION 'FAIL: vis não pode criar, editar ou cancelar reservas';
  END IF;

  -- Overrides allow/deny prevalecem sobre grants da role.
  INSERT INTO public.membership_overrides (membership_id, action, effect)
  VALUES (v_tec_membership, 'reservelab.lab.reserve', 'deny')
  ON CONFLICT (membership_id, action) DO UPDATE SET effect = 'deny';
  PERFORM set_config('request.jwt.claim.sub', v_uid::text, true);
  IF public.user_can_manage_lab_reservations(v_ws, 'reservelab.lab.reserve') THEN
    RAISE EXCEPTION 'FAIL: override deny precisa prevalecer sobre grant do tec';
  END IF;
  DELETE FROM public.membership_overrides
  WHERE membership_id = v_tec_membership AND action = 'reservelab.lab.reserve';

  INSERT INTO public.membership_overrides (membership_id, action, effect)
  VALUES (v_vis_membership, 'reservelab.lab.reserve', 'allow')
  ON CONFLICT (membership_id, action) DO UPDATE SET effect = 'allow';
  PERFORM set_config('request.jwt.claim.sub', v_uid_vis::text, true);
  IF NOT public.user_can_manage_lab_reservations(v_ws, 'reservelab.lab.reserve') THEN
    RAISE EXCEPTION 'FAIL: override allow deve conceder a Action ao membro';
  END IF;
  DELETE FROM public.membership_overrides
  WHERE membership_id = v_vis_membership AND action = 'reservelab.lab.reserve';

  -- Horários fora da janela operacional 07h–20h são inválidos no próprio banco.
  BEGIN
    INSERT INTO public.lab_reservations
      (workspace_id, created_by, professor, assunto, finalidade, data,
       horario_inicio, horario_fim, labs)
    VALUES
      (v_ws, v_uid, 'Prof. Fora', 'Fora do expediente', 'Teste de horário',
       current_date + 2, time '06:30', time '07:30', ARRAY['LAB01']);
    RAISE EXCEPTION 'FAIL: reserva fora da janela operacional foi aceita';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  -- Não permitir criar nem reagendar uma reserva para uma data passada.
  BEGIN
    INSERT INTO public.lab_reservations
      (workspace_id, created_by, professor, assunto, finalidade, data,
       horario_inicio, horario_fim, labs)
    VALUES
      (v_ws, v_uid, 'Prof. Passado', 'Data passada', 'Teste de data',
       (timezone('America/Sao_Paulo', now()))::date - 1, time '11:00', time '12:00', ARRAY['LAB01']);
    RAISE EXCEPTION 'FAIL: reserva com data passada foi aceita';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  -- Uma reserva no mesmo dia não pode começar em um horário já passado.
  IF (timezone('America/Sao_Paulo', now()))::time >= time '08:00' THEN
    BEGIN
      INSERT INTO public.lab_reservations
        (workspace_id, created_by, professor, assunto, finalidade, data,
         horario_inicio, horario_fim, labs)
      VALUES
        (v_ws, v_uid, 'Prof. Passado', 'Horário passado', 'Teste de horário',
         (timezone('America/Sao_Paulo', now()))::date,
         GREATEST(
           time '07:00',
           LEAST(
             ((timezone('America/Sao_Paulo', now()))::time - interval '1 hour')::time,
             time '18:00'
           )
         ),
         GREATEST(
           time '08:00',
           LEAST(
             ((timezone('America/Sao_Paulo', now()))::time - interval '1 hour')::time,
             time '18:00'
           ) + interval '1 hour'
         ),
         ARRAY['LAB01']);
      RAISE EXCEPTION 'FAIL: reserva com horário passado foi aceita';
    EXCEPTION WHEN check_violation THEN
      IF SQLERRM <> 'lab_reservation_start_in_past' THEN
        RAISE;
      END IF;
    END;
  END IF;

  -- A lista de laboratórios aceita apenas valores únicos.
  BEGIN
    INSERT INTO public.lab_reservations
      (workspace_id, created_by, professor, assunto, finalidade, data,
       horario_inicio, horario_fim, labs)
    VALUES
      (v_ws, v_uid, 'Prof. Duplicado', 'Labs duplicados', 'Teste de array',
       current_date + 2, time '11:00', time '12:00', ARRAY['LAB01','LAB01']);
    RAISE EXCEPTION 'FAIL: lista duplicada de laboratórios foi aceita';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  -- 4. Conflito real: Lab 1 e Lab 2 podem ser usados ao mesmo tempo separadamente;
  -- selecionar ambos deve colidir com qualquer uma das reservas existentes.
  PERFORM set_config('request.jwt.claim.sub', '', true);
  INSERT INTO public.lab_reservations
    (workspace_id, created_by, professor, assunto, finalidade, data,
     horario_inicio, horario_fim, labs)
  VALUES
    (v_ws, v_uid, 'Prof. A', 'Reserva Lab 1', 'Teste de conflito', current_date + 1,
     time '09:00', time '10:00', ARRAY['LAB01']) RETURNING id INTO v_lab1_id;

  INSERT INTO public.lab_reservations
    (workspace_id, created_by, professor, assunto, finalidade, data,
     horario_inicio, horario_fim, labs)
  VALUES
    (v_ws, v_uid, 'Prof. B', 'Reserva Lab 2', 'Teste de independência', current_date + 1,
     time '09:00', time '10:00', ARRAY['LAB02']) RETURNING id INTO v_lab2_id;

  SELECT count(*) INTO v_count
  FROM public.notification_outbox o
  JOIN public.app_notifications n ON n.id = o.notification_id
  WHERE n.workspace_id = v_ws
    AND n.module = 'reservelab'
    AND o.payload->>'context' = 'lab-created'
    AND o.payload->>'reservation_id' IN (v_lab1_id::text, v_lab2_id::text);
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'FAIL: cada nova reserva deve criar notificação in-app e outbox (encontradas %)', v_count;
  END IF;


  -- Solicitações pendentes também reservam o intervalo e impedem sobreposição.
  INSERT INTO public.lab_reservations
    (workspace_id, created_by, professor, assunto, finalidade, data,
     horario_inicio, horario_fim, labs, status)
  VALUES
    (v_ws, v_uid, 'Prof. Pendente', 'Solicitação pendente', 'Deve bloquear o horário',
     current_date + 1, time '10:00', time '11:00', ARRAY['LAB01'], 'pendente');

  BEGIN
    INSERT INTO public.lab_reservations
      (workspace_id, created_by, professor, assunto, finalidade, data,
       horario_inicio, horario_fim, labs)
    VALUES
      (v_ws, v_uid, 'Prof. D', 'Conflito com pendente', 'Deve ser rejeitada',
       current_date + 1, time '10:30', time '11:30', ARRAY['LAB01']);
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    v_pending_conflict := (SQLERRM = 'lab_reservation_conflict');
  END;
  IF NOT v_pending_conflict THEN
    RAISE EXCEPTION 'FAIL: solicitação pendente deve bloquear o intervalo';
  END IF;

  BEGIN
    INSERT INTO public.lab_reservations
      (workspace_id, created_by, professor, assunto, finalidade, data,
       horario_inicio, horario_fim, labs)
    VALUES
      (v_ws, v_uid, 'Prof. C', 'Reserva conjunta', 'Deve conflitar', current_date + 1,
       time '09:30', time '10:30', ARRAY['LAB01', 'LAB02']);
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    v_conflict := (SQLERRM = 'lab_reservation_conflict');
  END;
  IF NOT v_conflict THEN
    RAISE EXCEPTION 'FAIL: reserva conjunta deveria conflitar com Lab 1 e Lab 2';
  END IF;

  UPDATE public.lab_reservations
  SET status = 'cancelada'
  WHERE workspace_id = v_ws AND assunto = 'Reserva Lab 1';

  IF NOT EXISTS (
    SELECT 1 FROM public.notification_outbox o
    JOIN public.app_notifications n ON n.id = o.notification_id
    WHERE n.workspace_id = v_ws
      AND o.payload->>'context' = 'lab-updated'
      AND o.payload->>'reservation_id' = v_lab1_id::text
      AND o.payload->>'reservation_status' = 'cancelada'
  ) THEN
    RAISE EXCEPTION 'FAIL: cancelamento deve gerar evento de notificação transacional';
  END IF;

  INSERT INTO public.lab_reservations
    (workspace_id, created_by, professor, assunto, finalidade, data,
     horario_inicio, horario_fim, labs)
  VALUES
    (v_ws, v_uid, 'Prof. C', 'Reserva após cancelamento', 'Deve ser aceita', current_date + 1,
     time '09:00', time '10:00', ARRAY['LAB01']) RETURNING id INTO v_lab3_id;

  BEGIN
    UPDATE public.lab_reservations
    SET created_by = v_uid_adm
    WHERE workspace_id = v_ws AND assunto = 'Reserva Lab 2';
  EXCEPTION WHEN insufficient_privilege THEN
    v_immutable := true;
  END;
  IF NOT v_immutable THEN
    RAISE EXCEPTION 'FAIL: created_by precisa ser imutável após criação';
  END IF;

  -- Cleanup is deferred until the feature-gate checks run in independent SQL statements.

  RAISE NOTICE 'OK: 133 lab reservations RLS, RBAC, conflict and audit checks passed';
END $$;

-- The helper is STABLE and therefore intentionally sees one statement snapshot.
-- Run each check as its own top-level statement after changing disabled_apps.
SELECT set_config(
  'request.jwt.claim.sub',
  (SELECT user_id::text FROM ci_reservalab_gate_fixture),
  false
);

UPDATE public.workspaces w
SET disabled_apps = '["reservalab"]'::jsonb
FROM ci_reservalab_gate_fixture f
WHERE w.id = f.workspace_id;

DO $$
DECLARE
  v_ws uuid;
BEGIN
  SELECT workspace_id INTO v_ws FROM ci_reservalab_gate_fixture;
  IF public.reservalab_workspace_enabled(v_ws) THEN
    RAISE EXCEPTION 'FAIL: módulo ReservaLab desabilitado foi tratado como habilitado';
  END IF;
END $$;

UPDATE public.workspaces w
SET disabled_apps = '[]'::jsonb
FROM ci_reservalab_gate_fixture f
WHERE w.id = f.workspace_id;

DO $$
DECLARE
  v_ws uuid;
BEGIN
  SELECT workspace_id INTO v_ws FROM ci_reservalab_gate_fixture;
  IF NOT public.reservalab_workspace_enabled(v_ws) THEN
    RAISE EXCEPTION 'FAIL: módulo ReservaLab habilitado foi tratado como desabilitado';
  END IF;
END $$;

-- Final cleanup after the independent feature-gate assertions.
DO $$
DECLARE
  v_ws uuid;
  v_uid uuid;
  v_uid_adm uuid;
  v_uid_vis uuid;
BEGIN
  SELECT workspace_id, user_id
  INTO v_ws, v_uid
  FROM ci_reservalab_gate_fixture;

  SELECT id INTO v_uid_adm
  FROM public.profiles
  WHERE id <> v_uid
    AND EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.profile_id = public.profiles.id
        AND m.workspace_id = v_ws
        AND m.role_id = (SELECT id FROM public.roles WHERE slug = 'adm' AND workspace_id IS NULL)
    )
  LIMIT 1;

  SELECT id INTO v_uid_vis
  FROM public.profiles
  WHERE id <> v_uid
    AND id <> v_uid_adm
    AND EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.profile_id = public.profiles.id
        AND m.workspace_id = v_ws
        AND m.role_id = (SELECT id FROM public.roles WHERE slug = 'vis' AND workspace_id IS NULL)
    )
  LIMIT 1;

  DELETE FROM public.notification_outbox WHERE payload->>'workspace_id' = v_ws::text;
  DELETE FROM public.app_notifications WHERE workspace_id = v_ws;
  DELETE FROM public.lab_reservation_audit WHERE workspace_id = v_ws;
  DELETE FROM public.lab_reservations WHERE workspace_id = v_ws;
  DELETE FROM public.memberships WHERE workspace_id = v_ws;
  DELETE FROM auth.users WHERE id IN (v_uid, v_uid_adm, v_uid_vis);
  DELETE FROM public.app_audit_logs WHERE workspace_id = v_ws;
  DELETE FROM public.workspaces WHERE id = v_ws;
END $$;

DROP TABLE ci_reservalab_gate_fixture;
