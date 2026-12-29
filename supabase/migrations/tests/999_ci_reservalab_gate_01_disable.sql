-- Executado como consulta isolada: persiste o bloqueio antes da leitura STABLE.
UPDATE public.workspaces w
SET disabled_apps = '["reservelab"]'::jsonb
FROM public.ci_reservalab_gate_fixture f
WHERE w.id = f.workspace_id;
