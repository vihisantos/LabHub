-- Preferência individual para a sobreposição natalina do banner.
-- Desativada por padrão: nenhum perfil passa a exibir a arte automaticamente.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS banner_overlay_enabled boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.profiles.banner_overlay_enabled IS
  'Quando true, exibe a sobreposição natalina transparente no banner do perfil.';
