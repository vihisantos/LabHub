-- Halloween entra no calendário sazonal: 25 a 31 de outubro, todo ano,
-- com o mesmo bloqueio de aparência e cor dos demais eventos. A
-- preferência pessoal do admin aceita o tema pela regra v2 da 131,
-- que valida o formato da chave e não uma lista fechada.

INSERT INTO public.seasonal_theme_events
  (id, label, theme_key, start_month, start_day, end_month, end_day, enabled, lock_message)
VALUES
  ('halloween', 'Halloween', 'halloween', 10, 25, 10, 31, TRUE, 'DOCES OU TRAVESSURAS')
ON CONFLICT (id) DO NOTHING;

UPDATE public.seasonal_theme_events
SET label = 'Halloween',
    theme_key = 'halloween',
    start_month = 10,
    start_day = 25,
    end_month = 10,
    end_day = 31,
    enabled = TRUE,
    lock_message = 'DOCES OU TRAVESSURAS',
    updated_at = NOW()
WHERE id = 'halloween';
