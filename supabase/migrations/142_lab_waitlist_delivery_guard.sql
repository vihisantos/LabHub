-- 142: revalida o intervalo da lista de espera no instante da entrega do Push.

BEGIN;

CREATE OR REPLACE FUNCTION public.lab_waitlist_event_is_current(
  p_workspace_id uuid,
  p_waitlist_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.lab_reservation_waitlist w
    WHERE w.id = p_waitlist_id
      AND w.workspace_id = p_workspace_id
      AND w.status = 'notificada'
      AND NOT EXISTS (
        SELECT 1
        FROM public.lab_reservations r
        WHERE r.workspace_id = w.workspace_id
          AND r.data = w.data
          AND r.status IN ('ativa', 'pendente')
          AND r.labs && w.labs
          AND r.horario_inicio < w.horario_fim
          AND r.horario_fim > w.horario_inicio
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.lab_reservation_blocks b
        WHERE b.workspace_id = w.workspace_id
          AND b.status = 'ativa'
          AND w.data BETWEEN b.starts_on AND COALESCE(b.repeat_until, b.ends_on)
          AND (cardinality(b.repeat_days) = 0
            OR extract(dow FROM w.data)::smallint = ANY(b.repeat_days))
          AND b.labs && w.labs
          AND b.horario_inicio < w.horario_fim
          AND b.horario_fim > w.horario_inicio
      )
  );
$$;

REVOKE ALL PRIVILEGES ON FUNCTION public.lab_waitlist_event_is_current(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lab_waitlist_event_is_current(uuid, uuid) TO service_role;

COMMENT ON FUNCTION public.lab_waitlist_event_is_current(uuid, uuid) IS
  'Confirma que uma notificação da lista de espera ainda aponta para um intervalo liberado no momento da entrega.';

COMMIT;
