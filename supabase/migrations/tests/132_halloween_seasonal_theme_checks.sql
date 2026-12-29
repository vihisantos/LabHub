-- 132_halloween_seasonal_theme_checks.sql
-- Run after migration 132. No data is modified.
-- Verifica janela anual, mensagem de bloqueio e aceitação da chave pessoal.

DO $$
DECLARE
  event_start_month SMALLINT;
  event_start_day SMALLINT;
  event_end_month SMALLINT;
  event_end_day SMALLINT;
  event_enabled BOOLEAN;
  event_lock TEXT;
  preference_check TEXT;
BEGIN
  SELECT start_month, start_day, end_month, end_day, enabled, lock_message
    INTO event_start_month, event_start_day, event_end_month, event_end_day, event_enabled, event_lock
  FROM public.seasonal_theme_events
  WHERE id = 'halloween' AND theme_key = 'halloween';

  IF event_start_month IS DISTINCT FROM 10 OR event_start_day IS DISTINCT FROM 25
     OR event_end_month IS DISTINCT FROM 10 OR event_end_day IS DISTINCT FROM 31
     OR event_enabled IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION '132: Halloween deveria estar habilitado de 25/10 a 31/10';
  END IF;

  IF event_lock IS DISTINCT FROM 'DOCES OU TRAVESSURAS' THEN
    RAISE EXCEPTION '132: mensagem de bloqueio do Halloween inesperada: %', event_lock;
  END IF;

  SELECT pg_get_constraintdef(oid) INTO preference_check
  FROM pg_constraint
  WHERE conname = 'profiles_seasonal_theme_preference_v2_valid'
    AND conrelid = 'public.profiles'::regclass;

  IF preference_check IS NULL OR preference_check NOT LIKE '%halloween%' THEN
    RAISE EXCEPTION '132: preferência sazonal v2 deveria aceitar halloween';
  END IF;
END;
$$;
