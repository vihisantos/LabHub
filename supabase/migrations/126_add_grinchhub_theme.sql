-- Allow the seasonal GrinchHub theme in the existing profile preference.
-- Existing preferences and the default theme remain unchanged.
ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_theme_variant_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_theme_variant_check
  CHECK (theme_variant IN ('dark', 'dim', 'light', 'grinch'));
