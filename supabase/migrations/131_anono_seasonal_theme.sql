-- Ano Novo entra no calendário sazonal e o GrinchHub encurta.
--
-- Janelas globais, todo ano, determinadas só pelo calendário:
--   GrinchHub: 1º a 26 de dezembro
--   Ano Novo:  27 de dezembro a 10 de janeiro (cruza a virada do ano)
--
-- Durante qualquer evento ativo a aparência e a cor permanentes ficam
-- bloqueadas para todos, como já acontece no GrinchHub; a preferência
-- salva de cada usuário é preservada e volta quando o evento termina.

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
WHERE id = 'anono';

-- O tema sazonal pessoal do admin absoluto passa a aceitar o Ano Novo.
-- Expansão incremental: a coluna nova nasce com a regra larga, recebe os
-- valores da coluna legada e o app passa a ler e escrever nela. A coluna
-- legada e sua regra ficam intocadas, sem remoção destrutiva.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS seasonal_theme_preference_v2 TEXT NULL;

-- A regra valida o formato da chave (o mesmo padrão de
-- seasonal_theme_events.theme_key), não uma lista fechada: temas
-- sazonais novos entram sem precisar trocar a regra de novo. Quem
-- restringe aos temas com visual implementado é o app.
DO $
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'profiles_seasonal_theme_preference_v2_valid'
      AND conrelid = 'public.profiles'::regclass
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_seasonal_theme_preference_v2_valid
      CHECK (seasonal_theme_preference_v2 IS NULL OR seasonal_theme_preference_v2 ~ '^[a-z][a-z0-9_-]{0,39}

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
);
  END IF;
END;
$;

UPDATE public.profiles
SET seasonal_theme_preference_v2 = seasonal_theme_preference
WHERE seasonal_theme_preference IS NOT NULL
  AND seasonal_theme_preference_v2 IS NULL;

COMMENT ON COLUMN public.profiles.seasonal_theme_preference_v2 IS
  'Tema sazonal pessoal do admin absoluto (grinch ou anono); nunca altera o tema global dos demais usuários. Substitui seasonal_theme_preference, mantida intacta como legado.';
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
