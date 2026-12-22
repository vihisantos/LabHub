-- Ativa o tema Halloween no calendário sazonal global.
-- Janela anual: 25 a 31 de outubro, no fuso America/Sao_Paulo.
-- A migration 131 já ampliou a constraint da preferência v2 de forma
-- compatível; aqui apenas registramos o evento no calendário.

INSERT INTO public.seasonal_theme_events
  (id, label, theme_key, start_month, start_day, end_month, end_day, enabled, lock_message)
VALUES
  ('halloween', 'Halloween', 'halloween', 10, 25, 10, 31, TRUE, 'DOCES OU TRAVESSURAS')
ON CONFLICT (id) DO NOTHING;
