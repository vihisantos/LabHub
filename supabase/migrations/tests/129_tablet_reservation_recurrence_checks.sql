-- 129_tablet_reservation_recurrence_checks.sql
-- Run after migration 129. No data is modified.

DO $$
DECLARE
  v_missing integer;
BEGIN
  SELECT count(*) INTO v_missing
  FROM (VALUES
    ('recurrence_group_id'),
    ('recurrence_type'),
    ('recurrence_until')
  ) AS expected(column_name)
  WHERE NOT EXISTS (
    SELECT 1
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.table_name = 'tablet_reservations'
      AND c.column_name = expected.column_name
  );

  IF v_missing <> 0 THEN
    RAISE EXCEPTION 'FAIL: % recurrence column(s) missing from tablet_reservations', v_missing;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.tablet_reservations'::regclass
      AND conname = 'tablet_reservations_recurrence_type_check'
  ) THEN
    RAISE EXCEPTION 'FAIL: recurrence type constraint missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.tablet_reservations'::regclass
      AND conname = 'tablet_reservations_recurrence_metadata_check'
  ) THEN
    RAISE EXCEPTION 'FAIL: recurrence metadata constraint missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'tablet_reservations'
      AND indexname = 'idx_tablet_reservations_recurrence_group'
  ) THEN
    RAISE EXCEPTION 'FAIL: recurrence group index missing';
  END IF;

  RAISE NOTICE 'OK: tablet recurrence metadata, constraints and index are present';
END $$;
