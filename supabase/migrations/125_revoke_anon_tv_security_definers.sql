-- 125_revoke_anon_tv_security_definers.sql
-- Helpers e RPCs TV são contratos de sessões authenticated, não de anon.
-- Fecha EXECUTE herdado de PUBLIC e grants explícitos de anon, preservando
-- os contratos de execução para authenticated e service_role.

BEGIN;

REVOKE ALL PRIVILEGES ON FUNCTION public.can_access_tv_workspace(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_tv_workspace(uuid)
  TO authenticated, service_role;

REVOKE ALL PRIVILEGES ON FUNCTION public.tv_can_manage_workspace(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tv_can_manage_workspace(uuid)
  TO authenticated, service_role;

REVOKE ALL PRIVILEGES ON FUNCTION public.tv_device_owned(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tv_device_owned(uuid)
  TO authenticated, service_role;

REVOKE ALL PRIVILEGES ON FUNCTION public.tv_schedule_delete(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tv_schedule_delete(uuid)
  TO authenticated, service_role;

REVOKE ALL PRIVILEGES ON FUNCTION public.tv_schedule_upsert(
  uuid, uuid, date, date, text, text, uuid[], date[], boolean, integer, uuid
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tv_schedule_upsert(
  uuid, uuid, date, date, text, text, uuid[], date[], boolean, integer, uuid
) TO authenticated, service_role;

COMMIT;
