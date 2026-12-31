-- Contratos de segurança do fluxo de solicitação/aprovação de manutenção.
DO $$
DECLARE
  v_rls boolean;
  v_force_rls boolean;
  v_support_role uuid;
  v_tech_role uuid;
BEGIN
  SELECT c.relrowsecurity, c.relforcerowsecurity
    INTO v_rls, v_force_rls
  FROM pg_class c
  WHERE c.oid = 'public.lab_reservation_maintenance_requests'::regclass;
  IF NOT COALESCE(v_rls, false) OR NOT COALESCE(v_force_rls, false) THEN
    RAISE EXCEPTION 'FAIL: maintenance requests precisam de RLS habilitado e forçado';
  END IF;

  IF has_table_privilege('anon', 'public.lab_reservation_maintenance_requests', 'SELECT')
     OR has_table_privilege('anon', 'public.lab_reservation_maintenance_requests', 'INSERT') THEN
    RAISE EXCEPTION 'FAIL: anon não pode consultar nem inserir pedidos internos de manutenção';
  END IF;
  IF NOT has_table_privilege('authenticated', 'public.lab_reservation_maintenance_requests', 'SELECT')
     OR NOT has_table_privilege('authenticated', 'public.lab_reservation_maintenance_requests', 'INSERT')
     OR has_table_privilege('authenticated', 'public.lab_reservation_maintenance_requests', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.lab_reservation_maintenance_requests', 'DELETE') THEN
    RAISE EXCEPTION 'FAIL: authenticated só pode abrir pedidos e ler linhas autorizadas por RLS';
  END IF;

  SELECT id INTO v_support_role FROM public.roles WHERE slug='apoio_academico' AND workspace_id IS NULL;
  SELECT id INTO v_tech_role FROM public.roles WHERE slug='tec' AND workspace_id IS NULL;
  IF v_support_role IS NULL OR v_tech_role IS NULL THEN
    RAISE EXCEPTION 'FAIL: roles de Apoio Acadêmico e Técnico precisam existir';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.role_permissions WHERE role_id=v_support_role AND action='reservelab.lab.manage' AND scope='workspace')
     OR EXISTS (SELECT 1 FROM public.role_permissions WHERE role_id=v_support_role AND action IN ('reservelab.lab.reserve','reservelab.tablet.reserve','reservelab.tablet.cancel')) THEN
    RAISE EXCEPTION 'FAIL: Apoio Acadêmico deve gerir reservas, sem permissões de Técnico/Tablet';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.role_permissions WHERE role_id=v_tech_role AND action='reservelab.lab.reserve' AND scope='workspace')
     OR EXISTS (SELECT 1 FROM public.role_permissions WHERE role_id=v_tech_role AND action='reservelab.lab.manage') THEN
    RAISE EXCEPTION 'FAIL: Técnico deve solicitar reservas/manutenção, sem poder de aprovação';
  END IF;

  IF has_function_privilege('anon', 'public.decide_lab_reservation_maintenance_request(uuid,boolean,text,boolean,uuid[],boolean)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.decide_lab_reservation_maintenance_request(uuid,boolean,text,boolean,uuid[],boolean)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: RPC de decisão deve ser executável somente por autenticados autorizados no corpo da função';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public' AND tablename='lab_reservation_maintenance_requests'
      AND policyname='lab_reservation_maintenance_select'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public' AND tablename='lab_reservation_maintenance_requests'
      AND policyname='lab_reservation_maintenance_insert'
  ) THEN
    RAISE EXCEPTION 'FAIL: políticas RLS de leitura e criação não foram instaladas';
  END IF;
END $$;
