import type { ThemeVariant } from '../../core/auth/types'

/** Par de banners (principal + secundário) de um tema visual da Home. */
export interface HomeBannerPair {
  main: string
  secondary: string
}

/**
 * Banner principal do Coordenador Multiunidade com a caixa do CTA desenhado
 * na arte. A caixa é percentual do canvas 3723×1845 e cobre exatamente a
 * pílula do botão — cada arte tem a sua, porque a posição do botão muda
 * de banner para banner.
 */
export interface CoordinatorBanner {
  src: string
  ctaBox: { left: number; top: number; width: number; height: number }
}

/**
 * ÚNICA fonte de configuração do mapeamento
 * `theme_variant` (preferência global do usuário) → par de banners da Home.
 *
 * Não existir "Tema da Home" como preferência separada: o mesmo tema que
 * controla a aparência global do LabHub (classes `dark`/`dim`/`light`) também
 * escolhe o conjunto de banners exibido na Home.
 *
 * Correspondência verificada pela composição de cada SVG (textos/artes batem
 * com os mockups de referência):
 * - `light` (Claro)  → tema-1 (arte clara, "Central do LabHub")
 * - `dim`   (Sutil)  → tema-2 (fundo lilás suave)
 * - `dark`  (Escuro) → tema-3 (arte escura, textos brancos)
 *
 * Os nomes "Tema 1/2/3" existem apenas na organização dos arquivos em
 * `public/banners/`; no produto o usuário vê Escuro/Sutil/Claro.
 */
export const HOME_BANNERS_BY_THEME: Record<ThemeVariant, HomeBannerPair> = {
  light: {
    main: '/banners/tema-1/principal.svg',
    secondary: '/banners/tema-1/secundario.svg',
  },
  dim: {
    main: '/banners/tema-2/principal.svg',
    secondary: '/banners/tema-2/secundario.svg',
  },
  dark: {
    main: '/banners/tema-3/principal.svg',
    secondary: '/banners/tema-3/secundario.svg',
  },
  grinch: {
    main: '/banners/grinchhub/principal.svg',
    secondary: '/banners/grinchhub/secundario.svg',
  },
  anono: {
    main: '/banners/anono/principal.svg',
    secondary: '/banners/anono/secundario.svg',
  },
  halloween: {
    main: '/banners/halloween/principal.svg',
    secondary: '/banners/halloween/secundario.svg',
  },
}

/** Rótulo legível de cada tema global (textos alternativos/acessibilidade). */
export const HOME_THEME_LABELS: Record<ThemeVariant, string> = {
  dark: 'Escuro',
  dim: 'Sutil',
  light: 'Claro',
  grinch: 'GrinchHub',
  anono: 'Ano Novo',
  halloween: 'Halloween',
}

/**
 * Banner principal EXCLUSIVO do Coordenador Multiunidade — exceção contextual
 * à regra por tema. Quando `isCoordinatorMultiUnit` (fonte RBAC 2.0 existente,
 * `useCoordinator`) é verdadeiro, a Home exibe o banner do Coordenador em vez
 * do principal do tema. O banner secundário continua seguindo o tema global.
 */
export const COORDINATOR_HOME_BANNER = '/banners/coordenador.svg'

/**
 * Banner do Coordenador padrão, usado nos temas sem variante própria.
 * A caixa do CTA cobre a pílula `<rect x="279" y="1458" width="1407"
 * height="202">` de `coordenador.svg` (viewBox 3723×1845), em porcentagem.
 */
export const COORDINATOR_BANNER_DEFAULT: CoordinatorBanner = {
  src: COORDINATOR_HOME_BANNER,
  ctaBox: { left: 7.49, top: 79.02, width: 37.79, height: 10.95 },
}

/**
 * Variantes do banner do Coordenador por tema. Tema sem entrada aqui cai no
 * banner padrão — para tematizar um tema novo, basta adicionar a arte em
 * `public/banners/<tema>/coordenador.svg` e registrar a caixa da pílula
 * desenhada nela.
 */
export const COORDINATOR_BANNERS_BY_THEME: Partial<Record<ThemeVariant, CoordinatorBanner>> = {
  grinch: {
    src: '/banners/grinchhub/coordenador.svg',
    // Pílula "Acessar agora" da arte GrinchHub: x=210, y=1450, w=1240, h=240.
    ctaBox: { left: 5.64, top: 78.59, width: 33.31, height: 13.01 },
  },
  anono: {
    src: '/banners/anono/coordenador.svg',
    // Pílula "Hub do Coordenador" da arte de Ano Novo: x=1285, y=1431, w=1153, h=212.
    ctaBox: { left: 34.52, top: 77.56, width: 30.97, height: 11.49 },
  },
  halloween: {
    src: '/banners/halloween/coordenador.svg',
    // Pílula "Hub do Coordenador" da arte de Halloween: x=1152, y=1472, w=1177, h=212.
    ctaBox: { left: 30.94, top: 79.78, width: 31.62, height: 11.49 },
  },
}

/**
 * Resolve o par de banners do tema global ativo.
 * Valor inválido/ausente cai no tema padrão do LabHub (Escuro).
 */
export function homeBannersFor(theme: ThemeVariant): HomeBannerPair {
  return HOME_BANNERS_BY_THEME[theme] ?? HOME_BANNERS_BY_THEME.dark
}

/**
 * Resolve o banner do Coordenador para o tema ativo: a variante do tema
 * quando existe (ex.: GrinchHub), senão o banner padrão.
 */
export function coordinatorBannerFor(theme: ThemeVariant): CoordinatorBanner {
  return COORDINATOR_BANNERS_BY_THEME[theme] ?? COORDINATOR_BANNER_DEFAULT
}
