-- Ano Novo entra no calendário sazonal e o GrinchHub encurta.
--
-- Janelas globais, todo ano, determinadas só pelo calendário:
--   GrinchHub: 1º a 26 de dezembro
--   Ano Novo:  27 de dezembro a 10 de janeiro (cruza a virada do ano)
--   Halloween: 25 a 31 de outubro (chave aceita antecipadamente para manter
--              a validação de preferência estável na migration seguinte).
--
-- Durante qualquer evento ativo a aparência e a cor permanentes ficam
-- bloqueadas para todos; a preferência salva é preservada e restaurada.

UPDATE public.seasonal_theme_events
SET end_month = 12,
    end_day = 26,
    updated_at = NOW()
WHERE id = 'grinchhub';

INSERT INTO public.seasonal_theme_events
  (id, label, theme_key, start_month, start_day, end_month, end_day, enabled, lock_message)
VALUES
  ('anono', 'Ano Novo', 'anono', 12, 27, 1, 10, TRUE, 'O ANO NOVO TOMOU CONTA')
ON CONFLICT (id) DO NOTHING;

UPDATE public.seasonal_theme_events
SET label = 'Ano Novo',
    theme_key = 'anono',
    start_month = 12,
    start_day = 27,
    end_month = 1,
    end_day = 10,
    enabled = TRUE,
    lock_message = 'O ANO NOVO TOMOU CONTA',
    updated_at = NOW()
WHERE id = 'anono'
  AND (label IS DISTINCT FROM 'Ano Novo'
    OR theme_key IS DISTINCT FROM 'anono'
    OR start_month IS DISTINCT FROM 12
    OR start_day IS DISTINCT FROM 27
    OR end_month IS DISTINCT FROM 1
    OR end_day IS DISTINCT FROM 10
    OR enabled IS DISTINCT FROM TRUE
    OR lock_message IS DISTINCT FROM 'O ANO NOVO TOMOU CONTA');

-- Preferência sazonal pessoal do admin absoluto. A coluna legada permanece
-- intacta; a v2 aceita as três chaves sazonais desde sua criação.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS seasonal_theme_preference_v2 TEXT NULL;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_seasonal_theme_preference_v2_valid
  CHECK (seasonal_theme_preference_v2 IS NULL OR seasonal_theme_preference_v2 IN ('grinch', 'anono', 'halloween'));

UPDATE public.profiles
SET seasonal_theme_preference_v2 = seasonal_theme_preference
WHERE seasonal_theme_preference IS NOT NULL
  AND seasonal_theme_preference_v2 IS NULL;

COMMENT ON COLUMN public.profiles.seasonal_theme_preference_v2 IS
  'Tema sazonal pessoal do admin absoluto (grinch, anono ou halloween); nunca altera o tema global dos demais usuários. Substitui seasonal_theme_preference, mantida intacta como legado.';
COMMENT ON COLUMN public.profiles.seasonal_theme_preference IS
  'Legado da migration 128: substituída por seasonal_theme_preference_v2 na 131; o app não lê nem escreve mais nesta coluna.';

CREATE OR REPLACE FUNCTION public.guard_seasonal_theme_preference_v2()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.seasonal_theme_preference_v2 IS DISTINCT FROM OLD.seasonal_theme_preference_v2
     AND NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Somente o admin absoluto pode escolher um tema sazonal pessoal.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_guard_seasonal_theme_preference_v2 ON public.profiles;
CREATE TRIGGER profiles_guard_seasonal_theme_preference_v2
  BEFORE UPDATE OF seasonal_theme_preference_v2 ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_seasonal_theme_preference_v2();

REVOKE ALL ON FUNCTION public.guard_seasonal_theme_preference_v2() FROM PUBLIC, anon, authenticated;
