-- 129_tablet_reservation_recurrence.sql
-- Metadata for independent occurrences in a six-month tablet reservation series.
-- Existing reservations remain unchanged (all new columns are nullable).

ALTER TABLE public.tablet_reservations
  ADD COLUMN IF NOT EXISTS recurrence_group_id uuid,
  ADD COLUMN IF NOT EXISTS recurrence_type text,
  ADD COLUMN IF NOT EXISTS recurrence_until date;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.tablet_reservations'::regclass
      AND conname = 'tablet_reservations_recurrence_type_check'
  ) THEN
    ALTER TABLE public.tablet_reservations
      ADD CONSTRAINT tablet_reservations_recurrence_type_check
      CHECK (recurrence_type IS NULL OR recurrence_type IN ('weekly', 'monthly'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.tablet_reservations'::regclass
      AND conname = 'tablet_reservations_recurrence_metadata_check'
  ) THEN
    ALTER TABLE public.tablet_reservations
      ADD CONSTRAINT tablet_reservations_recurrence_metadata_check
      CHECK (
        (recurrence_group_id IS NULL AND recurrence_type IS NULL AND recurrence_until IS NULL)
        OR
        (recurrence_group_id IS NOT NULL AND recurrence_type IS NOT NULL AND recurrence_until IS NOT NULL)
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_tablet_reservations_recurrence_group
  ON public.tablet_reservations (recurrence_group_id)
  WHERE recurrence_group_id IS NOT NULL;

COMMENT ON COLUMN public.tablet_reservations.recurrence_group_id IS
  'Groups independent tablet reservation occurrences created by one recurring series.';
COMMENT ON COLUMN public.tablet_reservations.recurrence_type IS
  'Recurrence cadence for the series: weekly or monthly; NULL for one-off reservations.';
COMMENT ON COLUMN public.tablet_reservations.recurrence_until IS
  'Last date of the six-month recurrence window; NULL for one-off reservations.';
