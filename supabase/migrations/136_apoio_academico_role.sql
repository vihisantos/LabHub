-- 136 — Cargo Apoio Acadêmico (NSA) para Chamados e ReservaLab.
-- O cargo é o próprio NSA: solicitações de técnicos aguardam sua decisão.
BEGIN;

INSERT INTO public.roles (slug, workspace_id, name, description, is_system, is_default)
VALUES (
  'apoio_academico',
  NULL,
  'Apoio Acadêmico',
  'NSA: abre e acompanha chamados, consulta e administra reservas de laboratório',
  true,
  false
)
ON CONFLICT (slug) DO NOTHING;

UPDATE public.roles
SET name = 'Apoio Acadêmico',
    description = 'NSA: abre e acompanha chamados, consulta e administra reservas de laboratório'
WHERE slug = 'apoio_academico' AND workspace_id IS NULL;

DO $$
DECLARE
  v_role_id uuid;
BEGIN
  SELECT id INTO v_role_id
  FROM public.roles
  WHERE slug = 'apoio_academico' AND workspace_id IS NULL;

  IF v_role_id IS NULL THEN
    RAISE EXCEPTION 'role apoio_academico could not be created';
  END IF;

  -- Chamados: pode abrir e consultar chamados. A avaliação pública existente
  -- continua no fluxo por token; não se inventa uma Action que o backend não aplica.
  INSERT INTO public.role_permissions (role_id, action, scope)
  VALUES
    (v_role_id, 'ticket.create', 'workspace'),
    (v_role_id, 'ticket.view', 'workspace'),
    (v_role_id, 'reservelab.lab.manage', 'workspace')
  ON CONFLICT (role_id, action, scope) DO NOTHING;
END $$;

COMMIT;
