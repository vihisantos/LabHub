-- 135: quantidade de laboratórios configurável por workspace/campus.
-- A configuração é editada no menu de três pontos do workspace.
BEGIN;

ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS lab_count integer NOT NULL DEFAULT 2;

ALTER TABLE public.workspaces
  DROP CONSTRAINT IF EXISTS workspaces_lab_count_range;

ALTER TABLE public.workspaces
  ADD CONSTRAINT workspaces_lab_count_range
  CHECK (lab_count BETWEEN 1 AND 20);

-- A lista de laboratórios deixa de ser limitada globalmente a LAB01/LAB02.
-- Cada workspace define quantos laboratórios existem no próprio campus.
ALTER TABLE public.lab_reservations
  DROP CONSTRAINT IF EXISTS lab_reservations_valid_labs;

CREATE OR REPLACE FUNCTION public.validate_workspace_lab_reservation_labs()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_lab_count integer;
  v_lab text;
  v_lab_number integer;
BEGIN
  SELECT w.lab_count INTO v_lab_count
  FROM public.workspaces w
  WHERE w.id = NEW.workspace_id;

  IF v_lab_count IS NULL THEN
    RAISE EXCEPTION 'lab_reservation_workspace_not_found'
      USING ERRCODE = '23503';
  END IF;

  IF cardinality(NEW.labs) < 1
     OR cardinality(NEW.labs) > v_lab_count
     OR cardinality(NEW.labs) <> (
       SELECT count(DISTINCT item) FROM unnest(NEW.labs) AS item
     ) THEN
    RAISE EXCEPTION 'lab_reservation_invalid_labs_for_workspace'
      USING ERRCODE = '23514';
  END IF;

  FOREACH v_lab IN ARRAY NEW.labs LOOP
    IF v_lab !~ '^LAB[0-9]{2}$' THEN
      RAISE EXCEPTION 'lab_reservation_invalid_lab_id'
        USING ERRCODE = '23514';
    END IF;

    v_lab_number := substring(v_lab FROM 4)::integer;
    IF v_lab_number < 1 OR v_lab_number > v_lab_count THEN
      RAISE EXCEPTION 'lab_reservation_lab_not_configured'
        USING ERRCODE = '23514',
              DETAIL = format('%s não existe neste campus (configurado: %s laboratório(s)).', v_lab, v_lab_count);
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;

REVOKE ALL PRIVILEGES ON FUNCTION public.validate_workspace_lab_reservation_labs() FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION public.validate_workspace_lab_reservation_labs() FROM anon;
REVOKE ALL PRIVILEGES ON FUNCTION public.validate_workspace_lab_reservation_labs() FROM authenticated;
GRANT ALL PRIVILEGES ON FUNCTION public.validate_workspace_lab_reservation_labs() TO service_role;

DROP TRIGGER IF EXISTS trg_validate_workspace_lab_reservation_labs ON public.lab_reservations;
CREATE TRIGGER trg_validate_workspace_lab_reservation_labs
  BEFORE INSERT OR UPDATE OF workspace_id, labs
  ON public.lab_reservations
  FOR EACH ROW EXECUTE FUNCTION public.validate_workspace_lab_reservation_labs();

COMMENT ON COLUMN public.workspaces.lab_count IS
  'Quantidade de laboratórios físicos disponíveis no campus deste workspace (1–20), configurada nas opções do workspace.';

COMMIT;
