-- Contrato da migration 136 — Apoio Acadêmico é o NSA.
DO $$
DECLARE
  v_role_id uuid;
  v_count integer;
BEGIN
  SELECT id INTO v_role_id
  FROM public.roles
  WHERE slug = 'apoio_academico' AND workspace_id IS NULL;

  IF v_role_id IS NULL THEN
    RAISE EXCEPTION 'FAIL: role apoio_academico ausente';
  END IF;

  SELECT count(*) INTO v_count
  FROM public.role_permissions
  WHERE role_id = v_role_id
    AND scope = 'workspace'
    AND action IN ('ticket.create', 'ticket.view', 'reservelab.lab.manage');

  IF v_count <> 3 THEN
    RAISE EXCEPTION 'FAIL: Apoio Academico deve ter exatamente as 3 Actions aprovadas; encontrou %', v_count;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.role_permissions
  WHERE role_id = v_role_id
    AND (action LIKE 'admin.%'
      OR action IN ('ticket.delete', 'ticket.assign', 'reservelab.push.manage'));

  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL: Apoio Academico recebeu permissão fora do escopo';
  END IF;
END $$;
