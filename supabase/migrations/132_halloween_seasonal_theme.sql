-- Ativa o tema Halloween no calendário sazonal global.
-- Janela anual: 25 a 31 de outubro, no fuso America/Sao_Paulo.
-- A preferência pessoal v2 passa a aceitar a chave halloween sem alterar
-- a migration 131 já aplicada e verificada em staging.

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_seasonal_theme_preference_v2_valid;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_seasonal_theme_preference_v2_valid
  CHECK (
    seasonal_theme_preference_v2 IS NULL
    OR seasonal_theme_preference_v2 IN ('grinch', 'anono', 'halloween')
  );

INSERT INTO public.seasonal_theme_events
  (id, label, theme_key, start_month, start_day, end_month, end_day, enabled, lock_message)
VALUES
  ('halloween', 'Halloween', 'halloween', 10, 25, 10, 31, TRUE, 'DOCES OU TRAVESSURAS')
ON CONFLICT (id) DO UPDATE SET
  label = EXCLUDED.label,
  theme_key = EXCLUDED.theme_key,
  start_month = EXCLUDED.start_month,
  start_day = EXCLUDED.start_day,
  end_month = EXCLUDED.end_month,
  end_day = EXCLUDED.end_day,
  enabled = EXCLUDED.enabled,
  lock_message = EXCLUDED.lock_message,
  updated_at = NOW()
WHERE seasonal_theme_events.id = 'halloween';
