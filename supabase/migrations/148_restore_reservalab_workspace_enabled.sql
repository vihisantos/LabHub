-- Restore the ReservaLab workspace feature gate.
-- Staging history may already contain migration 134, but the function created by
-- migration 133 is absent from pg_proc. Keep 133/134 immutable and repair
-- the missing database object with a forward-only migration.

CREATE OR REPLACE FUNCTION public.reservalab_workspace_enabled(ws_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.workspaces w
    WHERE w.id = ws_id
      AND NOT (COALESCE(w.disabled_apps, '[]'::jsonb) ? 'reservelab')
      AND (public.is_super_admin() OR public.user_belongs_to_workspace(w.id))
  )
$$;

REVOKE ALL PRIVILEGES ON FUNCTION public.reservalab_workspace_enabled(uuid) FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION public.reservalab_workspace_enabled(uuid) FROM anon;
GRANT ALL PRIVILEGES ON FUNCTION public.reservalab_workspace_enabled(uuid) TO authenticated;
