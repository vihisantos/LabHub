DO $$
DECLARE
  v_policy pg_policy%ROWTYPE;
  v_using text;
  v_check text;
BEGIN
  SELECT * INTO v_policy
  FROM pg_policy
  WHERE polrelid = 'public.lab_reservations'::regclass
    AND polname = 'lab_reservations_update';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'FAIL: política de UPDATE de reservas ausente';
  END IF;

  v_using := pg_get_expr(v_policy.polqual, v_policy.polrelid);
  v_check := pg_get_expr(v_policy.polwithcheck, v_policy.polrelid);

  IF v_using NOT LIKE '%reservelab.lab.manage%'
     OR v_check NOT LIKE '%reservelab.lab.manage%' THEN
    RAISE EXCEPTION 'FAIL: UPDATE não exige permissão de gestão do ReservaLab';
  END IF;

  IF v_using LIKE '%created_by%'
     OR v_check LIKE '%created_by%'
     OR v_using LIKE '%reservelab.lab.reserve%'
     OR v_check LIKE '%reservelab.lab.reserve%' THEN
    RAISE EXCEPTION 'FAIL: técnico ainda pode atualizar reserva própria pela RLS';
  END IF;
END $$;
