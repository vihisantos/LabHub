-- 132_halloween_seasonal_theme_checks.sql
-- Run after migration 132. No data is modified.

DO $$
DECLARE
  start_month SMALLINT;
  start_day SMALLINT;
  end_month SMALLINT;
  end_day SMALLINT;
  lock_message TEXT;
  is_enabled BOOLEAN;
BEGIN
  SELECT start_month, start_day, end_month, end_day, lock_message, enabled
    INTO start_month, start_day, end_month, end_day, lock_message, is_enabled
  FROM public.seasonal_theme_events WHERE id = 'halloween';

  IF start_month IS DISTINCT FROM 10 OR start_day IS DISTINCT FROM 25
     OR end_month IS DISTINCT FROM 10 OR end_day IS DISTINCT FROM 31 THEN
    RAISE EXCEPTION '132: Halloween deveria ir de 25/10 a 31/10, veio %/% a %/%',
      start_month, start_day, end_month, end_day;
  END IF;
  IF lock_message IS DISTINCT FROM 'DOCES OU TRAVESSURAS' THEN
    RAISE EXCEPTION '132: lock_message do Halloween inesperada: %', lock_message;
  END IF;
  IF is_enabled IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION '132: evento do Halloween deveria estar habilitado';
  END IF;
END $$;
