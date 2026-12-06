-- 125_revoke_anon_tv_security_definers.sql
-- Helpers e RPCs TV são contratos de sessões authenticated, não de anon.
-- Revoga apenas PUBLIC/anon. Os grants existentes de authenticated e
-- service_role permanecem intactos, sem recriação ou alteração de ACLs.

BEGIN;

REVOKE ALL PRIVILEGES ON FUNCTION public.can_access_tv_workspace(uuid)
  FROM PUBLIC, anon;

REVOKE ALL PRIVILEGES ON FUNCTION public.tv_can_manage_workspace(uuid)
  FROM PUBLIC, anon;

REVOKE ALL PRIVILEGES ON FUNCTION public.tv_device_owned(uuid)
  FROM PUBLIC, anon;

REVOKE ALL PRIVILEGES ON FUNCTION public.tv_schedule_delete(uuid)
  FROM PUBLIC, anon;

REVOKE ALL PRIVILEGES ON FUNCTION public.tv_schedule_upsert(
  uuid, uuid, date, date, text, text, uuid[], date[], boolean, integer, uuid
) FROM PUBLIC, anon;

COMMIT;
