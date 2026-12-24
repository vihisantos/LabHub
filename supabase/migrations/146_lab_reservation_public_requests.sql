-- 146: solicitações públicas de reserva, com validação humana do NSA.
-- O token de acompanhamento é armazenado somente como SHA-256; não há envio automático de e-mail.
BEGIN;

CREATE TABLE IF NOT EXISTS public.lab_reservation_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE RESTRICT,
  tracking_token_hash text NOT NULL UNIQUE CHECK (tracking_token_hash ~ '^[a-f0-9]{64}$'),
  requester_name text NOT NULL CHECK (length(btrim(requester_name)) BETWEEN 3 AND 120),
  requester_email text NOT NULL CHECK (length(btrim(requester_email)) BETWEEN 5 AND 254),
  professor text NOT NULL CHECK (length(btrim(professor)) BETWEEN 3 AND 120),
  assunto text NOT NULL CHECK (length(btrim(assunto)) BETWEEN 3 AND 160),
  finalidade text NOT NULL CHECK (length(btrim(finalidade)) BETWEEN 3 AND 2000),
  observacoes text NOT NULL DEFAULT '' CHECK (length(observacoes) <= 2000),
  alunos integer CHECK (alunos IS NULL OR alunos BETWEEN 1 AND 200),
  data date NOT NULL,
  horario_inicio time NOT NULL,
  horario_fim time NOT NULL,
  labs text[] NOT NULL CHECK (cardinality(labs) BETWEEN 1 AND 2),
  status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'aprovada', 'recusada')),
  rejection_reason text,
  decided_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  decided_at timestamptz,
  reservation_id uuid REFERENCES public.lab_reservations(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT lab_reservation_requests_valid_time CHECK (
    horario_inicio >= time '07:00' AND horario_fim <= time '20:00' AND horario_fim > horario_inicio
  )
);

CREATE INDEX IF NOT EXISTS idx_lab_reservation_requests_workspace_status_created
  ON public.lab_reservation_requests (workspace_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lab_reservation_requests_created_at
  ON public.lab_reservation_requests (created_at DESC);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'lab_reservation_requests'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.lab_reservation_requests;
  END IF;
END $$;

ALTER TABLE public.lab_reservation_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lab_reservation_requests FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.lab_reservation_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.lab_reservation_requests TO authenticated;
GRANT ALL ON public.lab_reservation_requests TO service_role;

CREATE POLICY lab_reservation_requests_select_manage
  ON public.lab_reservation_requests FOR SELECT TO authenticated
  USING (
    public.reservalab_workspace_enabled(workspace_id)
    AND (public.is_super_admin() OR public.user_can_manage_lab_reservations(workspace_id, 'reservelab.lab.manage'))
  );

CREATE OR REPLACE FUNCTION public.decide_lab_reservation_request(
  p_request_id uuid,
  p_approve boolean,
  p_rejection_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_request public.lab_reservation_requests;
  v_reservation public.lab_reservations;
  v_actor uuid := auth.uid();
  v_lab_count integer;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'lab_reservation_auth_required' USING ERRCODE = '42501';
  END IF;
  IF p_approve IS NULL THEN
    RAISE EXCEPTION 'lab_reservation_decision_required' USING ERRCODE = '22023';
  END IF;
  IF NOT p_approve AND length(btrim(COALESCE(p_rejection_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'lab_reservation_rejection_reason_required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_request FROM public.lab_reservation_requests
  WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'lab_reservation_request_not_found' USING ERRCODE = 'P0002'; END IF;
  IF NOT public.reservalab_workspace_enabled(v_request.workspace_id)
     OR NOT (public.is_super_admin() OR public.user_can_manage_lab_reservations(v_request.workspace_id, 'reservelab.lab.manage')) THEN
    RAISE EXCEPTION 'lab_reservation_manage_forbidden' USING ERRCODE = '42501';
  END IF;
  IF v_request.status <> 'pendente' THEN
    RAISE EXCEPTION 'lab_reservation_request_not_pending' USING ERRCODE = '55000';
  END IF;

  IF p_approve THEN
    SELECT lab_count INTO v_lab_count FROM public.workspaces WHERE id = v_request.workspace_id;
    IF v_lab_count IS NULL OR EXISTS (
      SELECT 1 FROM unnest(v_request.labs) AS l(lab)
      WHERE l.lab !~ '^LAB[0-9]{2}$' OR substring(l.lab FROM 4)::integer > v_lab_count
    ) THEN
      RAISE EXCEPTION 'lab_reservation_request_invalid_labs' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.lab_reservations (
      workspace_id, created_by, professor, assunto, finalidade, observacoes, alunos,
      data, horario_inicio, horario_fim, labs, status, decided_by, decided_at
    ) VALUES (
      v_request.workspace_id, v_actor, v_request.professor, v_request.assunto,
      v_request.finalidade, v_request.observacoes, v_request.alunos,
      v_request.data, v_request.horario_inicio, v_request.horario_fim, v_request.labs,
      'ativa', v_actor, clock_timestamp()
    ) RETURNING * INTO v_reservation;

    UPDATE public.lab_reservation_requests
    SET status = 'aprovada', decided_by = v_actor, decided_at = clock_timestamp(), reservation_id = v_reservation.id
    WHERE id = p_request_id RETURNING * INTO v_request;
  ELSE
    UPDATE public.lab_reservation_requests
    SET status = 'recusada', rejection_reason = left(btrim(p_rejection_reason), 1000),
        decided_by = v_actor, decided_at = clock_timestamp()
    WHERE id = p_request_id RETURNING * INTO v_request;
  END IF;
  RETURN to_jsonb(v_request) - 'tracking_token_hash';
END;
$$;

REVOKE ALL ON FUNCTION public.decide_lab_reservation_request(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decide_lab_reservation_request(uuid, boolean, text) TO authenticated, service_role;

COMMENT ON TABLE public.lab_reservation_requests IS
  'Pedidos públicos de reserva aguardando validação manual do NSA; não envia e-mails automaticamente.';

COMMIT;
