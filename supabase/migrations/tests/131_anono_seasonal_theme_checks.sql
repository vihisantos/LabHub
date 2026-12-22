-- 131_anono_seasonal_theme_checks.sql
-- Run after migration 131. No data is modified.
-- Checks: calendário do GrinchHub encurtado, evento do Ano Novo cruzando
-- a virada do ano e preferência pessoal v2 aceitando o Ano Novo sem
-- tocar na coluna legada.

DO $$
DECLARE
  grinch_end_month SMALLINT;
  grinch_end_day SMALLINT;
  anono_start_month SMALLINT;
  anono_start_day SMALLINT;
  anono_end_month SMALLINT;
  anono_end_day SMALLINT;
  anono_lock TEXT;
  v2_check TEXT;
  legacy_check TEXT;
  guard_exists BOOLEAN;
BEGIN
  SELECT end_month, end_day INTO grinch_end_month, grinch_end_day
  FROM public.seasonal_theme_events WHERE id = 'grinchhub';
  IF grinch_end_month IS DISTINCT FROM 12 OR grinch_end_day IS DISTINCT FROM 26 THEN
    RAISE EXCEPTION '131: GrinchHub deveria terminar em 26/12, veio %/%', grinch_end_month, grinch_end_day;
  END IF;

  SELECT start_month, start_day, end_month, end_day, lock_message
    INTO anono_start_month, anono_start_day, anono_end_month, anono_end_day, anono_lock
  FROM public.seasonal_theme_events WHERE id = 'anono';
  IF anono_start_month IS DISTINCT FROM 12 OR anono_start_day IS DISTINCT FROM 27
     OR anono_end_month IS DISTINCT FROM 1 OR anono_end_day IS DISTINCT FROM 10 THEN
    RAISE EXCEPTION '131: Ano Novo deveria ir de 27/12 a 10/01, veio %/% a %/%',
      anono_start_month, anono_start_day, anono_end_month, anono_end_day;
  END IF;
  IF anono_lock IS DISTINCT FROM 'O ANO NOVO TOMOU CONTA' THEN
    RAISE EXCEPTION '131: lock_message do Ano Novo inesperada: %', anono_lock;
  END IF;

  SELECT pg_get_constraintdef(oid) INTO v2_check
  FROM pg_constraint
  WHERE conname = 'profiles_seasonal_theme_preference_v2_valid'
    AND conrelid = 'public.profiles'::regclass;
  IF v2_check IS NULL OR v2_check NOT LIKE '%seasonal_theme_preference_v2%' THEN
    RAISE EXCEPTION '131: regra v2 deveria validar o formato da chave, veio %', v2_check;
  END IF;

  SELECT pg_get_constraintdef(oid) INTO legacy_check
  FROM pg_constraint
  WHERE conname = 'profiles_seasonal_theme_preference_valid'
    AND conrelid = 'public.profiles'::regclass;
  IF legacy_check IS NULL THEN
    RAISE EXCEPTION '131: a regra legada deveria continuar existindo intacta';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'profiles_guard_seasonal_theme_preference_v2'
      AND tgrelid = 'public.profiles'::regclass
      AND NOT tgisinternal
  ) INTO guard_exists;
  IF NOT guard_exists THEN
    RAISE EXCEPTION '131: trigger de guarda da preferência v2 ausente';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.profiles
    WHERE seasonal_theme_preference IS NOT NULL
      AND seasonal_theme_preference_v2 IS NULL
  ) THEN
    RAISE EXCEPTION '131: backfill da preferência v2 incompleto';
  END IF;
END $$;
