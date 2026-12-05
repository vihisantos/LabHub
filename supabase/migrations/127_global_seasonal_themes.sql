-- Seasonal themes are platform-wide events, not per-user profile preferences.
-- A single control row supports automatic calendar mode and superadmin override.
CREATE TABLE IF NOT EXISTS public.seasonal_theme_events (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  theme_key TEXT NOT NULL CHECK (theme_key ~ '^[a-z][a-z0-9_-]{0,39}$'),
  start_month SMALLINT NOT NULL CHECK (start_month BETWEEN 1 AND 12),
  start_day SMALLINT NOT NULL CHECK (start_day BETWEEN 1 AND 31),
  end_month SMALLINT NOT NULL CHECK (end_month BETWEEN 1 AND 12),
  end_day SMALLINT NOT NULL CHECK (end_day BETWEEN 1 AND 31),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT seasonal_theme_events_valid_dates CHECK (
    start_day <= CASE
      WHEN start_month = 2 THEN 29
      WHEN start_month IN (4, 6, 9, 11) THEN 30
      ELSE 31
    END
    AND end_day <= CASE
      WHEN end_month = 2 THEN 29
      WHEN end_month IN (4, 6, 9, 11) THEN 30
      ELSE 31
    END
  )
);

INSERT INTO public.seasonal_theme_events
  (id, label, theme_key, start_month, start_day, end_month, end_day, enabled)
VALUES
  ('grinchhub', 'GrinchHub', 'grinch', 12, 1, 12, 31, TRUE)
ON CONFLICT (id) DO UPDATE SET
  label = EXCLUDED.label,
  theme_key = EXCLUDED.theme_key,
  start_month = EXCLUDED.start_month,
  start_day = EXCLUDED.start_day,
  end_month = EXCLUDED.end_month,
  end_day = EXCLUDED.end_day;

CREATE TABLE IF NOT EXISTS public.seasonal_theme_control (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton = TRUE),
  mode TEXT NOT NULL DEFAULT 'automatic'
    CHECK (mode IN ('automatic', 'manual')),
  active_theme_id TEXT NULL REFERENCES public.seasonal_theme_events(id) ON DELETE SET NULL,
  updated_by UUID NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT seasonal_theme_control_mode_target CHECK (
    (mode = 'automatic' AND active_theme_id IS NULL)
    OR mode = 'manual'
  )
);

INSERT INTO public.seasonal_theme_control (singleton, mode, active_theme_id)
VALUES (TRUE, 'automatic', NULL)
ON CONFLICT (singleton) DO NOTHING;

ALTER TABLE public.seasonal_theme_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seasonal_theme_control ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS seasonal_theme_events_select ON public.seasonal_theme_events;
CREATE POLICY seasonal_theme_events_select
  ON public.seasonal_theme_events FOR SELECT TO authenticated
  USING (TRUE);

DROP POLICY IF EXISTS seasonal_theme_events_insert ON public.seasonal_theme_events;
CREATE POLICY seasonal_theme_events_insert
  ON public.seasonal_theme_events FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_super_admin()));

DROP POLICY IF EXISTS seasonal_theme_events_update ON public.seasonal_theme_events;
CREATE POLICY seasonal_theme_events_update
  ON public.seasonal_theme_events FOR UPDATE TO authenticated
  USING ((SELECT public.is_super_admin()))
  WITH CHECK ((SELECT public.is_super_admin()));

DROP POLICY IF EXISTS seasonal_theme_events_delete ON public.seasonal_theme_events;
CREATE POLICY seasonal_theme_events_delete
  ON public.seasonal_theme_events FOR DELETE TO authenticated
  USING ((SELECT public.is_super_admin()));

DROP POLICY IF EXISTS seasonal_theme_control_select ON public.seasonal_theme_control;
CREATE POLICY seasonal_theme_control_select
  ON public.seasonal_theme_control FOR SELECT TO authenticated
  USING (TRUE);

DROP POLICY IF EXISTS seasonal_theme_control_insert ON public.seasonal_theme_control;
CREATE POLICY seasonal_theme_control_insert
  ON public.seasonal_theme_control FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_super_admin()));

DROP POLICY IF EXISTS seasonal_theme_control_update ON public.seasonal_theme_control;
CREATE POLICY seasonal_theme_control_update
  ON public.seasonal_theme_control FOR UPDATE TO authenticated
  USING ((SELECT public.is_super_admin()))
  WITH CHECK ((SELECT public.is_super_admin()));

GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.seasonal_theme_events TO authenticated;
GRANT SELECT, INSERT, UPDATE
  ON public.seasonal_theme_control TO authenticated;

COMMENT ON TABLE public.seasonal_theme_events IS
  'Calendário global de temas sazonais. Leitura autenticada; escrita exclusiva do superadmin.';
COMMENT ON TABLE public.seasonal_theme_control IS
  'Controle global do tema sazonal: automático pelo calendário ou override manual exclusivo do superadmin.';

-- GrinchHub is no longer a personal profile preference; its lifecycle is global.
ALTER TABLE public.profiles DROP COLUMN IF EXISTS grinch_theme_enabled;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'seasonal_theme_control'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.seasonal_theme_control;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'seasonal_theme_events'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.seasonal_theme_events;
    END IF;
  END IF;
END
$$;
