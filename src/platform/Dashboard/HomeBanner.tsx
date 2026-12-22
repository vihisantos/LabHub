import { useTheme } from '../../lib/ThemeContext'
import { useCoordinator } from '../../core/permissions/useCoordinator'
import { BannerImage } from '../../lib/components/BannerImage'
import { HOME_THEME_LABELS, coordinatorBannerFor, homeBannersFor } from './homeBanners'

/**
 * Banner principal da Home — SVG completo do tema sazonal ativo ou da
 * aparência escolhida. O calendário sazonal é independente da preferência
 * visual para que Ano Novo mantenha seus banners durante a troca de aparência.
 *
 * EXCEÇÃO (sem nova RBAC): Coordenador Multiunidade (`isCoordinatorMultiUnit`
 * da fonte já existente `useCoordinator`) vê o banner do Coordenador em vez
 * do principal do tema. O banner acompanha o tema quando o tema tem variante
 * própria do Coordenador (ex.: GrinchHub); nos demais temas, cai no banner
 * padrão `/banners/coordenador.svg`. Usuários comuns continuam no par do
 * `theme_variant` (light/dim/dark → 1/2/3).
 *
 * Nesse banner, o próprio CTA desenhado na arte leva para `/coordenador` — é o
 * único ponto de acesso à área de Coordenação na Home. A caixa clicável cobre
 * exatamente a pílula do botão de cada arte (ver `coordinatorBannerFor`). A
 * condição é a MESMA que já decide a exibição do asset
 * (`isCoordinatorMultiUnit`); nenhuma regra de acesso é criada ou alterada aqui.
 */
export function HomeBanner() {
  const { theme, seasonalTheme } = useTheme()
  const bannerTheme = seasonalTheme ?? theme
  const { isCoordinatorMultiUnit } = useCoordinator()

  if (isCoordinatorMultiUnit) {
    const coordinator = coordinatorBannerFor(bannerTheme)
    return (
      <BannerImage
        src={coordinator.src}
        alt="Banner principal da Home — Coordenador Multiunidade"
        eager
        hotspot={{
          to: '/coordenador',
          label: 'Entrar na área de Coordenação',
          box: coordinator.ctaBox,
        }}
      />
    )
  }

  const { main } = homeBannersFor(bannerTheme)
  const label = HOME_THEME_LABELS[bannerTheme] ?? 'Escuro'
  return <BannerImage src={main} alt={`Banner principal da Home — tema ${label}`} eager />
}

/**
 * Banner secundário (rodapé do conteúdo) — segue o tema sazonal ativo ou,
 * fora de evento, o par da aparência escolhida. Nunca diverge do principal.
 */
export function HomeBannerSecondary() {
  const { theme, seasonalTheme } = useTheme()
  const bannerTheme = seasonalTheme ?? theme
  const { secondary } = homeBannersFor(bannerTheme)
  const label = HOME_THEME_LABELS[bannerTheme] ?? 'Escuro'
  return <BannerImage src={secondary} alt={`Banner de apoio da Home — tema ${label}`} />
}
