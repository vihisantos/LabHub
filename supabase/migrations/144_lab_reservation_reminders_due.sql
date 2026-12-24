-- 144: consulta apenas lembretes de laboratório realmente dentro da janela.
-- Evita baixar todas as reservas ativas do dia em cada tick periódico.

BEGIN;

CREATE INDEX IF NOT EXISTS idx_lab_reservations_active_reminder
  ON public.lab_reservations (data, horario_inicio)
  WHERE status = 'ativa';

CREATE OR REPLACE FUNCTION public.lab_reservation_reminders_due(
  p_from timestamptz,
  p_to timestamptz
)
RETURNS TABLE (
  id uuid,
  workspace_id uuid,
  created_by uuid,
  professor text,
  assunto text,
  data date,
  horario_inicio time,
  labs text[],
  status text,
  updated_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT r.id, r.workspace_id, r.created_by, r.professor, r.assunto,
         r.data, r.horario_inicio, r.labs, r.status, r.updated_at
  FROM public.lab_reservations r
  WHERE p_from IS NOT NULL
    AND p_to IS NOT NULL
    AND p_to > p_from
    AND r.status = 'ativa'
    AND r.data BETWEEN
      (p_from AT TIME ZONE 'America/Sao_Paulo')::date
      AND (p_to AT TIME ZONE 'America/Sao_Paulo')::date
    AND ((r.data + r.horario_inicio) AT TIME ZONE 'America/Sao_Paulo') > p_from
    AND ((r.data + r.horario_inicio) AT TIME ZONE 'America/Sao_Paulo') <= p_to
  ORDER BY r.data ASC, r.horario_inicio ASC, r.id ASC
  LIMIT 1000;
$$;

REVOKE ALL PRIVILEGES ON FUNCTION public.lab_reservation_reminders_due(timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lab_reservation_reminders_due(timestamptz, timestamptz) TO service_role;

COMMENT ON FUNCTION public.lab_reservation_reminders_due(timestamptz, timestamptz) IS
  'Retorna somente reservas ativas cujo início cai na janela de lembrete, em horário de São Paulo.';

COMMIT;
