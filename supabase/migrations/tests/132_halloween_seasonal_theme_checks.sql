-- 132_halloween_seasonal_theme_checks.sql
-- Run after migration 132. No data is modified.

DO $$
DECLARE
  h_start_month SMALLINT;
  h_start_day SMALLINT;
  h_end_month SMALLINT;
  h_end_day SMALLINT;
  h_lock_message TEXT;
  h_enabled BOOLEAN;
BEGIN
  SELECT e.start_month, e.start_day, e.end_month, e.end_day, e.lock_message, e.enabled
    INTO h_start_month, h_start_day, h_end_month, h_end_day, h_lock_message, h_enabled
  FROM public.seasonal_theme_events AS e WHERE e.id = 'halloween';

  IF h_start_month IS DISTINCT FROM 10 OR h_start_day IS DISTINCT FROM 25
     OR h_end_month IS DISTINCT FROM 10 OR h_end_day IS DISTINCT FROM 31 THEN
    RAISE EXCEPTION '132: Halloween deveria ir de 25/10 a 31/10, veio %/% a %/%',
      h_start_month, h_start_day, h_end_month, h_end_day;
  END IF;
  IF h_lock_message IS DISTINCT FROM 'DOCES OU TRAVESSURAS' THEN
    RAISE EXCEPTION '132: lock_message do Halloween inesperada: %', h_lock_message;
  END IF;
  IF h_enabled IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION '132: evento do Halloween deveria estar habilitado';
  END IF;
END $$;
