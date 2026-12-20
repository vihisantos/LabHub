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
ON CONFLICT (id) DO UPDATE
SET label = EXCLUDED.label,
    theme_key = EXCLUDED.theme_key,
    start_month = EXCLUDED.start_month,
    start_day = EXCLUDED.start_day,
    end_month = EXCLUDED.end_month,
    end_day = EXCLUDED.end_day,
    enabled = EXCLUDED.enabled,
    lock_message = EXCLUDED.lock_message,
    updated_at = NOW();

-- O tema sazonal pessoal do admin absoluto passa a aceitar o Ano Novo.
ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_seasonal_theme_preference_valid;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_seasonal_theme_preference_valid
  CHECK (seasonal_theme_preference IS NULL OR seasonal_theme_preference IN ('grinch', 'anono'));
