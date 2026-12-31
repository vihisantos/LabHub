-- Restore the ReservaLab workspace feature gate when migration 135 is
-- present in the ledger but the function is missing from the live schema.
-- This is a forward-only repair; historical migrations and ledger rows remain
-- untouched.

CREATE OR REPLACE FUNCTION public.reservalab_workspace_enabled(ws_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.workspaces AS w
    WHERE w.id = ws_id
      AND NOT (COALESCE(w.disabled_apps, '[]'::jsonb) ? 'reservelab')
      AND (
        public.is_super_admin()
        OR public.user_belongs_to_workspace(w.id)
      )
  );
$$;

REVOKE ALL PRIVILEGES
  ON FUNCTION public.reservalab_workspace_enabled(uuid)
  FROM PUBLIC, anon;

GRANT EXECUTE
  ON FUNCTION public.reservalab_workspace_enabled(uuid)
  TO authenticated;

COMMENT ON FUNCTION public.reservalab_workspace_enabled(uuid) IS
  'Returns whether the current user may access ReservaLab in the target workspace.';
