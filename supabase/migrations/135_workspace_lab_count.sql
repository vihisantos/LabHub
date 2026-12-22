-- 135: quantidade de laboratórios configurável por workspace/campus.
-- A configuração é editada no menu de três pontos do workspace.
BEGIN;

ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS lab_count integer DEFAULT 2;

UPDATE public.workspaces SET lab_count = 2 WHERE lab_count IS NULL;
ALTER TABLE public.workspaces ALTER COLUMN lab_count SET DEFAULT 2;
ALTER TABLE public.workspaces ALTER COLUMN lab_count SET NOT NULL;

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
  WHERE w.id = NEW.workspace_id
  FOR SHARE;

  IF v_lab_count IS NULL THEN
    RAISE EXCEPTION 'lab_reservation_workspace_not_found'
      USING ERRCODE = '23503';
  END IF;

  IF NEW.labs IS NULL
     OR cardinality(NEW.labs) < 1
     OR cardinality(NEW.labs) > v_lab_count
     OR cardinality(NEW.labs) <> (
       SELECT count(DISTINCT lab_id) FROM unnest(NEW.labs) AS items(lab_id)
     ) THEN
    RAISE EXCEPTION 'lab_reservation_invalid_labs_for_workspace'
      USING ERRCODE = '23514';
  END IF;

  FOREACH v_lab IN ARRAY NEW.labs LOOP
    IF v_lab IS NULL OR v_lab !~ '^LAB[0-9]{2}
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


-- Não permite reduzir a quantidade do campus abaixo de laboratórios que ainda
-- possuem reservas ativas. Primeiro é necessário realocar/cancelar essas reservas.
CREATE OR REPLACE FUNCTION public.guard_workspace_lab_count_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $
BEGIN
  IF NEW.lab_count < OLD.lab_count AND EXISTS (
    SELECT 1
    FROM public.lab_reservations r
    CROSS JOIN LATERAL unnest(r.labs) AS reserved_labs(lab_id)
    WHERE r.workspace_id = OLD.id
      AND r.status = 'ativa'
      AND substring(reserved_labs.lab_id FROM 4)::integer > NEW.lab_count
  ) THEN
    RAISE EXCEPTION 'lab_reservation_count_below_active_reservations'
      USING ERRCODE = '23514',
            DETAIL = 'Existem reservas ativas em laboratórios acima da nova quantidade configurada.';
  END IF;
  RETURN NEW;
END;
$;

REVOKE ALL PRIVILEGES ON FUNCTION public.guard_workspace_lab_count_change() FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION public.guard_workspace_lab_count_change() FROM anon;
REVOKE ALL PRIVILEGES ON FUNCTION public.guard_workspace_lab_count_change() FROM authenticated;
GRANT ALL PRIVILEGES ON FUNCTION public.guard_workspace_lab_count_change() TO service_role;

DROP TRIGGER IF EXISTS trg_guard_workspace_lab_count_change ON public.workspaces;
CREATE TRIGGER trg_guard_workspace_lab_count_change
  BEFORE UPDATE OF lab_count ON public.workspaces
  FOR EACH ROW EXECUTE FUNCTION public.guard_workspace_lab_count_change();

COMMENT ON COLUMN public.workspaces.lab_count IS
  'Quantidade de laboratórios físicos disponíveis no campus deste workspace (1–20), configurada nas opções do workspace.';

COMMIT;
 THEN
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
