-- Todas as FKs da fila de manutenção precisam de índice de cobertura não parcial.
DO $$
DECLARE
  v_missing text;
BEGIN
  SELECT string_agg(column_name, ', ' ORDER BY column_name)
  INTO v_missing
  FROM (VALUES ('workspace_id'), ('created_by'), ('reviewed_by'), ('created_block_id')) AS required(column_name)
  WHERE NOT EXISTS (
    SELECT 1
    FROM pg_index i
    JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    WHERE i.indrelid='public.lab_reservation_maintenance_requests'::regclass
      AND i.indisvalid AND i.indpred IS NULL
      AND a.attname=required.column_name
  );
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL: FKs sem índice de cobertura: %', v_missing;
  END IF;
END $$;
