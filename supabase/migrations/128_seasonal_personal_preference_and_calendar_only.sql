-- Personal seasonal themes belong only to the absolute administrator.
-- Global seasonal events are activated exclusively by their calendar dates.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS seasonal_theme_preference TEXT NULL;

-- Preserve a previous Grinch choice only for the platform creator/admin.
UPDATE public.profiles
SET seasonal_theme_preference = 'grinch'
WHERE is_super_admin IS TRUE
  AND grinch_theme_enabled IS TRUE
  AND seasonal_theme_preference IS NULL;

ALTER TABLE public.profiles DROP COLUMN IF EXISTS grinch_theme_enabled;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_seasonal_theme_preference_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_seasonal_theme_preference_check
  CHECK (seasonal_theme_preference IS NULL OR seasonal_theme_preference IN ('grinch'));

ALTER TABLE public.seasonal_theme_events
  ADD COLUMN IF NOT EXISTS lock_message TEXT NULL;

-- Remove the old manual global override entirely. No profile action can
-- activate or suppress a platform-wide seasonal event outside its calendar.
-- Legacy global override table is intentionally retained to preserve existing data.
-- The application no longer reads or writes this table; seasonal activation is calendar-only.

COMMENT ON COLUMN public.profiles.seasonal_theme_preference IS
  'Tema sazonal pessoal do admin absoluto; nunca altera o tema global dos demais usuários.';
COMMENT ON COLUMN public.seasonal_theme_events.lock_message IS
  'Mensagem personalizada do bloqueio visual durante o evento; GrinchHub usa sua mensagem exclusiva.';


CREATE OR REPLACE FUNCTION public.guard_seasonal_theme_preference()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.seasonal_theme_preference IS DISTINCT FROM OLD.seasonal_theme_preference
     AND NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Somente o admin absoluto pode escolher um tema sazonal pessoal.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_guard_seasonal_theme_preference ON public.profiles;
CREATE TRIGGER profiles_guard_seasonal_theme_preference
  BEFORE UPDATE OF seasonal_theme_preference ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_seasonal_theme_preference();

REVOKE ALL ON FUNCTION public.guard_seasonal_theme_preference() FROM PUBLIC, anon, authenticated;
