-- Restaura o workspace em consulta separada da validação.
UPDATE public.workspaces w
SET disabled_apps = '[]'::jsonb
FROM public.ci_reservalab_gate_fixture f
WHERE w.id = f.workspace_id;
