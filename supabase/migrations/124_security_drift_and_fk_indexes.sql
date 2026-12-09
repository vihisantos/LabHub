-- 124_security_drift_and_fk_indexes.sql
-- Fecha divergências de segurança observadas entre produção e staging.
-- Sem alteração ou exclusão de dados operacionais.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Tabelas administrativas internas: service_role only, deny-by-default.
--    A ausência de policies é intencional; o backend usa service_role.
-- ---------------------------------------------------------------------------
ALTER TABLE public.workspace_backups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL PRIVILEGES ON TABLE public.workspace_backups
  FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public.workspace_audit_logs
  FROM PUBLIC, anon, authenticated;

GRANT ALL PRIVILEGES ON TABLE public.workspace_backups TO service_role;
GRANT ALL PRIVILEGES ON TABLE public.workspace_audit_logs TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Auth: restaurar o trigger que existe no staging e está ausente em produção.
--    A função usa referências public qualificadas e built-ins de pg_catalog.
-- ---------------------------------------------------------------------------
ALTER FUNCTION public.handle_new_user() SET search_path = pg_catalog;

DO $$
DECLARE
  v_trigger_function oid;
BEGIN
  SELECT tgfoid
    INTO v_trigger_function
  FROM pg_trigger
  WHERE tgrelid = 'auth.users'::regclass
    AND tgname = 'on_auth_user_created'
    AND NOT tgisinternal;

  IF NOT FOUND THEN
    CREATE TRIGGER on_auth_user_created
      AFTER INSERT ON auth.users
      FOR EACH ROW
      EXECUTE FUNCTION public.handle_new_user();
  ELSIF v_trigger_function <> 'public.handle_new_user()'::regprocedure THEN
    RAISE EXCEPTION
      'on_auth_user_created exists but does not call public.handle_new_user()';
  END IF;
END
$$;

-- Trigger functions are invoked by PostgreSQL through their triggers.
-- They are not public RPC endpoints and must not be directly executable
-- by anon/authenticated/PUBLIC.
REVOKE ALL PRIVILEGES ON FUNCTION public.handle_new_user()
  FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON FUNCTION public.handle_new_user() TO service_role;
REVOKE ALL PRIVILEGES ON FUNCTION public.audit_memberships_change()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON FUNCTION public.audit_profiles_change()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON FUNCTION public.guard_profile_privileged_columns()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON FUNCTION public.patrimonio_apply_movement()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON FUNCTION public.patrimonio_asset_created_history()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON FUNCTION public.patrimonio_assets_create_guard()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON FUNCTION public.patrimonio_assets_guard()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON FUNCTION public.tv_event_device_guard()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON FUNCTION public.tv_schedule_day_guard()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON FUNCTION public.tv_schedule_event_guard()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON FUNCTION public.tv_schedule_target_guard()
  FROM PUBLIC, anon, authenticated;
-- These two trigger functions have an explicit authenticated EXECUTE contract
-- retained by migrations 046 and 048; only PUBLIC/anon are removed.
REVOKE ALL PRIVILEGES ON FUNCTION public.trg_memberships_manager_guard()
  FROM PUBLIC, anon;
REVOKE ALL PRIVILEGES ON FUNCTION public.trg_purge_workspace_ids()
  FROM PUBLIC, anon;

-- ---------------------------------------------------------------------------
-- 3. Validar constraint já existente após confirmar ausência de status inválido.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass
      AND conname = 'profiles_status_check'
      AND NOT convalidated
  ) THEN
    ALTER TABLE public.profiles VALIDATE CONSTRAINT profiles_status_check;
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- 4. Otimização sem mudança semântica: auth.uid() avaliado uma vez por query.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS tv_music_requests_insert ON public.tv_music_requests;
CREATE POLICY tv_music_requests_insert
  ON public.tv_music_requests
  FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT auth.uid()) = requested_by);

-- ---------------------------------------------------------------------------
-- 5. Índices de cobertura para FKs apontadas pelos advisors.
--    As tabelas são pequenas nos ambientes auditados; índices B-tree normais
--    mantêm a migration transacional e idempotente.
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_pcare_action_logs_workspace_id_fk
  ON pcare.action_logs (workspace_id);
CREATE INDEX IF NOT EXISTS idx_pcare_checklist_templates_workspace_id_fk
  ON pcare.checklist_templates (workspace_id);
CREATE INDEX IF NOT EXISTS idx_pcare_maintenance_workspace_id_fk
  ON pcare.maintenance (workspace_id);
CREATE INDEX IF NOT EXISTS idx_pcare_part_usage_workspace_id_fk
  ON pcare.part_usage (workspace_id);
CREATE INDEX IF NOT EXISTS idx_pcare_parts_workspace_id_fk
  ON pcare.parts (workspace_id);
CREATE INDEX IF NOT EXISTS idx_pcare_pc_checklists_workspace_id_fk
  ON pcare.pc_checklists (workspace_id);
CREATE INDEX IF NOT EXISTS idx_pcare_pcs_workspace_id_fk
  ON pcare.pcs (workspace_id);

-- pcare.assets existe somente no staging atual; manter compatibilidade
-- com produção sem criar tabela nem alterar o schema funcional.
DO $$
BEGIN
  IF to_regclass('pcare.assets') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_pcare_assets_parent_asset_id_fk
      ON pcare.assets ("parentAssetId");
    CREATE INDEX IF NOT EXISTS idx_pcare_assets_workspace_id_fk
      ON pcare.assets (workspace_id);
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_public_app_data_backups_created_by_fk
  ON public.app_data_backups (created_by);
CREATE INDEX IF NOT EXISTS idx_public_asset_movements_performed_by_fk
  ON public.asset_movements (performed_by);
CREATE INDEX IF NOT EXISTS idx_public_asset_movements_to_location_id_fk
  ON public.asset_movements (to_location_id);
CREATE INDEX IF NOT EXISTS idx_public_asset_movements_to_responsible_id_fk
  ON public.asset_movements (to_responsible_id);
CREATE INDEX IF NOT EXISTS idx_public_assets_location_id_fk
  ON public.assets (location_id);
CREATE INDEX IF NOT EXISTS idx_public_notification_outbox_notification_id_fk
  ON public.notification_outbox (notification_id);
CREATE INDEX IF NOT EXISTS idx_public_patrimonio_responsibles_profile_id_fk
  ON public.patrimonio_responsibles (profile_id);
CREATE INDEX IF NOT EXISTS idx_public_tablet_reservations_cancelled_by_fk
  ON public.tablet_reservations (cancelled_by);
CREATE INDEX IF NOT EXISTS idx_public_ticket_events_workspace_id_fk
  ON public.ticket_events (workspace_id);
CREATE INDEX IF NOT EXISTS idx_public_tv_activation_codes_user_id_fk
  ON public.tv_activation_codes (user_id);
CREATE INDEX IF NOT EXISTS idx_public_tv_activation_codes_workspace_id_fk
  ON public.tv_activation_codes (workspace_id);
CREATE INDEX IF NOT EXISTS idx_public_tv_devices_user_id_fk
  ON public.tv_devices (user_id);
CREATE INDEX IF NOT EXISTS idx_public_tv_gallery_photos_workspace_id_fk
  ON public.tv_gallery_photos (workspace_id);
CREATE INDEX IF NOT EXISTS idx_public_tv_music_requests_requested_by_fk
  ON public.tv_music_requests (requested_by);
CREATE INDEX IF NOT EXISTS idx_public_tv_music_requests_reviewed_by_fk
  ON public.tv_music_requests (reviewed_by);
CREATE INDEX IF NOT EXISTS idx_public_tv_music_tracks_workspace_id_fk
  ON public.tv_music_tracks (workspace_id);
CREATE INDEX IF NOT EXISTS idx_public_tv_schedule_targets_device_id_fk
  ON public.tv_schedule_targets (device_id);
CREATE INDEX IF NOT EXISTS idx_public_tv_station_current_snapshot_track_id_fk
  ON public.tv_station (current_snapshot_track_id);
CREATE INDEX IF NOT EXISTS idx_public_tv_station_queue_snapshot_id_fk
  ON public.tv_station (queue_snapshot_id);
CREATE INDEX IF NOT EXISTS idx_public_workspace_app_settings_updated_by_fk
  ON public.workspace_app_settings (updated_by);

CREATE INDEX IF NOT EXISTS idx_stock_stock_inventory_counts_workspace_id_fk
  ON stock.stock_inventory_counts (workspace_id);
CREATE INDEX IF NOT EXISTS idx_stock_stock_inventory_cycles_workspace_id_fk
  ON stock.stock_inventory_cycles (workspace_id);
CREATE INDEX IF NOT EXISTS idx_stock_stock_items_workspace_id_fk
  ON stock.stock_items (workspace_id);
CREATE INDEX IF NOT EXISTS idx_stock_stock_kits_workspace_id_fk
  ON stock.stock_kits (workspace_id);
CREATE INDEX IF NOT EXISTS idx_stock_stock_maintenance_workspace_id_fk
  ON stock.stock_maintenance (workspace_id);
CREATE INDEX IF NOT EXISTS idx_stock_stock_movements_workspace_id_fk
  ON stock.stock_movements (workspace_id);
CREATE INDEX IF NOT EXISTS idx_stock_stock_photos_workspace_id_fk
  ON stock.stock_photos (workspace_id);

COMMIT;
