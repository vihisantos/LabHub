-- Store GrinchHub as a reversible seasonal override.
-- The user's existing theme_variant remains untouched while GrinchHub is active.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS grinch_theme_enabled BOOLEAN NOT NULL DEFAULT FALSE;
