-- 131_anono_seasonal_theme_checks.sql
-- Run after migration 131. No data is modified.

DO $$
BEGIN
  -- GrinchHub termina em 26 de dezembro.
  IF NOT EXISTS (
    SELECT 1 FROM public.seasonal_theme_events
    WHERE id = 'grinchhub'
      AND theme_key = 'grinch'
      AND start_month = 12 AND start_day = 1
      AND end_month = 12 AND end_day = 26
      AND enabled IS TRUE
  ) THEN
    RAISE EXCEPTION 'FAIL: grinchhub event window is not 12/01-12/26';
  END IF;

  -- Ano Novo cobre 27 de dezembro a 10 de janeiro, cruzando o ano.
  IF NOT EXISTS (
    SELECT 1 FROM public.seasonal_theme_events
    WHERE id = 'anono'
      AND theme_key = 'anono'
      AND start_month = 12 AND start_day = 27
      AND end_month = 1 AND end_day = 10
      AND enabled IS TRUE
      AND lock_message = 'O ANO NOVO TOMOU CONTA'
  ) THEN
    RAISE EXCEPTION 'FAIL: anono event window is not 12/27-01/10';
  END IF;

  -- A preferência sazonal pessoal aceita grinch e anono.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass
      AND conname = 'profiles_seasonal_theme_preference_valid'
      AND pg_get_constraintdef(oid) LIKE '%''anono''%'
  ) THEN
    RAISE EXCEPTION 'FAIL: profiles seasonal preference constraint does not accept anono';
  END IF;
END
$$;
