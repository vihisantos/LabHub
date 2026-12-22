-- 138: habilita eventos Realtime da agenda de laboratórios.
-- A agenda depende de eventos pontuais; não usa polling para detectar mudanças.
BEGIN;

DO $
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    CREATE PUBLICATION supabase_realtime;
  END IF;
END
$;

DO $
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'lab_reservations'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.lab_reservations;
  END IF;
END
$$;

COMMIT;
