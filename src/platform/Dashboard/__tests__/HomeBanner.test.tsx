import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { ThemeVariant } from '../../../core/auth/types'
import { HomeBanner, HomeBannerSecondary } from '../HomeBanner'
import {
  COORDINATOR_BANNER_DEFAULT,
  COORDINATOR_HOME_BANNER,
  HOME_BANNERS_BY_THEME,
  coordinatorBannerFor,
  homeBannersFor,
} from '../homeBanners'

const mockTheme = vi.hoisted(() => vi.fn<() => ThemeVariant>(() => 'dark'))
const mockSeasonalTheme = vi.hoisted(() => vi.fn<() => ThemeVariant | null>(() => null))
const mockIsCoordinatorMultiUnit = vi.hoisted(() => vi.fn<() => boolean>(() => false))

vi.mock('../../../lib/ThemeContext', () => ({
  useTheme: () => ({ theme: mockTheme(), seasonalTheme: mockSeasonalTheme(), accent: 'blue', setTheme: vi.fn(), setAccent: vi.fn(), toggle: vi.fn(), seasonalActive: !!mockSeasonalTheme() }),
}))

vi.mock('../../../core/permissions/useCoordinator', () => ({
  useCoordinator: () => ({
    units: [],
    loading: false,
    failed: false,
    refresh: vi.fn(),
    isCoordinator: mockIsCoordinatorMultiUnit(),
    isCoordinatorMultiUnit: mockIsCoordinatorMultiUnit(),
  }),
}))

function bannerSrcs(): string[] {
  return Array.from(document.querySelectorAll('img[src^="/banners/"]')).map(
    (img) => img.getAttribute('src') ?? '',
  )
}

/** O CTA do banner do coordenador navega via `useNavigate`: precisa de Router. */
function renderBanners() {
  return render(
    <MemoryRouter>
      <HomeBanner />
      <HomeBannerSecondary />
    </MemoryRouter>,
  )
}

function coordinatorCta(): HTMLAnchorElement | null {
  return document.querySelector<HTMLAnchorElement>('a[aria-label="Entrar na área de Coordenação"]')
}

beforeEach(() => {
  mockTheme.mockReturnValue('dark')
  mockSeasonalTheme.mockReturnValue(null)
  mockIsCoordinatorMultiUnit.mockReturnValue(false)
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('homeBannersFor — mapeamento theme_variant → par de banners', () => {
  it('cada tema global resolve o seu par de SVGs (fonte única de configuração)', () => {
    expect(homeBannersFor('light')).toEqual({
      main: '/banners/tema-1/principal.svg',
      secondary: '/banners/tema-1/secundario.svg',
    })
    expect(homeBannersFor('dim')).toEqual({
      main: '/banners/tema-2/principal.svg',
      secondary: '/banners/tema-2/secundario.svg',
    })
    expect(homeBannersFor('dark')).toEqual({
      main: '/banners/tema-3/principal.svg',
      secondary: '/banners/tema-3/secundario.svg',
    })
    expect(homeBannersFor('grinch')).toEqual({
      main: '/banners/grinchhub/principal.svg',
      secondary: '/banners/grinchhub/secundario.svg',
    })
    expect(homeBannersFor('anono')).toEqual({
      main: '/banners/anono/principal.svg',
      secondary: '/banners/anono/secundario.svg',
    })
    expect(homeBannersFor('halloween')).toEqual({
      main: '/banners/halloween/principal.svg',
      secondary: '/banners/halloween/secundario.svg',
    })
  })

  it('os pares são distintos (nenhum tema reaproveita o par de outro)', () => {
    const mains = Object.values(HOME_BANNERS_BY_THEME).map((p) => p.main)
    expect(new Set(mains).size).toBe(6)
    const secondaries = Object.values(HOME_BANNERS_BY_THEME).map((p) => p.secondary)
    expect(new Set(secondaries).size).toBe(6)
  })

  it('valor inválido cai no tema padrão (Escuro)', () => {
    expect(homeBannersFor('invalido' as ThemeVariant)).toEqual(HOME_BANNERS_BY_THEME.dark)
  })
})

describe('HomeBanner + HomeBannerSecondary', () => {
  it.each([
    ['dark', 'tema-3'],
    ['dim', 'tema-2'],
    ['light', 'tema-1'],
    ['grinch', 'grinchhub'],
    ['anono', 'anono'],
    ['halloween', 'halloween'],
  ] as const)('tema %s renderiza o par %s (principal + secundário)', (theme, folder) => {
    mockTheme.mockReturnValue(theme as ThemeVariant)
    render(
      <>
        <HomeBanner />
        <HomeBannerSecondary />
      </>,
    )
    const srcs = bannerSrcs()
    expect(srcs).toContain(`/banners/${folder}/principal.svg`)
    expect(srcs).toContain(`/banners/${folder}/secundario.svg`)
  })

  it('principal e secundário NUNCA ficam com temas diferentes', () => {
    for (const theme of ['dark', 'dim', 'light', 'grinch', 'anono', 'halloween'] as const) {
      mockTheme.mockReturnValue(theme)
      const { unmount } = render(
        <>
          <HomeBanner />
          <HomeBannerSecondary />
        </>,
      )
      const srcs = bannerSrcs()
      expect(srcs.length).toBe(2)
      const folders = new Set(srcs.map((s) => s.split('/')[2]))
      expect(folders.size).toBe(1)
      unmount()
    }
  })

  it('troca de tema no Perfil agrega o novo par na Home (sem seleção local)', () => {
    mockTheme.mockReturnValue('dark')
    const { rerender } = render(
      <>
        <HomeBanner />
        <HomeBannerSecondary />
      </>,
    )
    expect(bannerSrcs()).toContain('/banners/tema-3/principal.svg')

    // Usuário troca o tema global no Perfil → context notifica → Home reage.
    mockTheme.mockReturnValue('light')
    rerender(
      <>
        <HomeBanner />
        <HomeBannerSecondary />
      </>,
    )
    const srcs = bannerSrcs()
    expect(srcs).toContain('/banners/tema-1/principal.svg')
    expect(srcs).toContain('/banners/tema-1/secundario.svg')
    // Camada base antiga permanece visível até a nova carregar (crossfade).
    expect(srcs).toContain('/banners/tema-3/principal.svg')
  })

  it('sem carousel/autoplay: os srcs não mudam sozinhos com o tempo', () => {
    vi.useFakeTimers()
    try {
      render(
        <>
          <HomeBanner />
          <HomeBannerSecondary />
        </>,
      )
      const antes = bannerSrcs()
      act(() => {
        vi.advanceTimersByTime(60_000)
      })
      expect(bannerSrcs()).toEqual(antes)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('HomeBanner — Coordenador Multiunidade (exceção ao tema)', () => {
  it('coordenador vê /banners/coordenador.svg como principal nos TRÊS temas', () => {
    mockIsCoordinatorMultiUnit.mockReturnValue(true)
    for (const theme of ['light', 'dim', 'dark'] as const) {
      mockTheme.mockReturnValue(theme)
      const { unmount } = renderBanners()
      const srcs = bannerSrcs()
      // Principal: sempre o banner do Coordenador, independente do tema.
      expect(srcs).toContain('/banners/coordenador.svg')
      // Secundário: continua no par do tema global (não recebe a exceção).
      const { secondary } = homeBannersFor(theme)
      expect(srcs).toContain(secondary)
      // O principal do tema NÃO aparece para o coordenador.
      expect(srcs).not.toContain(homeBannersFor(theme).main)
      expect(srcs.length).toBe(2)
      unmount()
    }
  })

  it('constante aponta para o asset oficial /banners/coordenador.svg', () => {
    expect(COORDINATOR_HOME_BANNER).toBe('/banners/coordenador.svg')
  })

  it('no tema GrinchHub o coordenador vê a variante tematizada do banner', () => {
    mockIsCoordinatorMultiUnit.mockReturnValue(true)
    mockTheme.mockReturnValue('grinch')
    renderBanners()
    const srcs = bannerSrcs()
    // Principal: variante do Coordenador do tema GrinchHub.
    expect(srcs).toContain('/banners/grinchhub/coordenador.svg')
    expect(srcs).not.toContain('/banners/coordenador.svg')
    // Secundário: continua no par do tema global.
    expect(srcs).toContain('/banners/grinchhub/secundario.svg')
    expect(srcs).not.toContain('/banners/grinchhub/principal.svg')
    expect(srcs.length).toBe(2)
  })

  it('o CTA do GrinchHub cobre a pílula desenhada na arte tematizada', () => {
    mockIsCoordinatorMultiUnit.mockReturnValue(true)
    mockTheme.mockReturnValue('grinch')
    renderBanners()
    const cta = coordinatorCta()!
    expect(cta).toHaveAttribute('href', '/coordenador')
    // Pílula "Acessar agora" da arte GrinchHub: x=210 y=1450 w=1240 h=240 (3723x1845).
    expect(cta.style.left).toBe('5.64%')
    expect(cta.style.top).toBe('78.59%')
    expect(cta.style.width).toBe('33.31%')
    expect(cta.style.height).toBe('13.01%')
  })

  it('no tema Ano Novo o coordenador vê a variante tematizada do banner', () => {
    mockIsCoordinatorMultiUnit.mockReturnValue(true)
    mockTheme.mockReturnValue('anono')
    renderBanners()
    const srcs = bannerSrcs()
    // Principal: variante do Coordenador do tema Ano Novo.
    expect(srcs).toContain('/banners/anono/coordenador.svg')
    expect(srcs).not.toContain('/banners/coordenador.svg')
    // Secundário: continua no par do tema global.
    expect(srcs).toContain('/banners/anono/secundario.svg')
    expect(srcs).not.toContain('/banners/anono/principal.svg')
    expect(srcs.length).toBe(2)
  })

  it('o CTA do Ano Novo cobre a pílula desenhada na arte tematizada', () => {
    mockIsCoordinatorMultiUnit.mockReturnValue(true)
    mockTheme.mockReturnValue('anono')
    renderBanners()
    const cta = coordinatorCta()!
    expect(cta).toHaveAttribute('href', '/coordenador')
    // Pílula "Hub do Coordenador" da arte de Ano Novo: x=1285 y=1431 w=1153 h=212 (3723x1845).
    expect(cta.style.left).toBe('34.52%')
    expect(cta.style.top).toBe('77.56%')
    expect(cta.style.width).toBe('30.97%')
    expect(cta.style.height).toBe('11.49%')
  })

  it('no tema Halloween o coordenador vê a variante tematizada do banner', () => {
    mockIsCoordinatorMultiUnit.mockReturnValue(true)
    mockTheme.mockReturnValue('halloween')
    renderBanners()
    const srcs = bannerSrcs()
    expect(srcs).toContain('/banners/halloween/coordenador.svg')
    expect(srcs).not.toContain('/banners/coordenador.svg')
    expect(srcs).toContain('/banners/halloween/secundario.svg')
    expect(srcs).not.toContain('/banners/halloween/principal.svg')
    expect(srcs.length).toBe(2)
  })

  it('o CTA do Halloween cobre a pílula desenhada na arte tematizada', () => {
    mockIsCoordinatorMultiUnit.mockReturnValue(true)
    mockTheme.mockReturnValue('halloween')
    renderBanners()
    const cta = coordinatorCta()!
    expect(cta).toHaveAttribute('href', '/coordenador')
    // Pílula "Hub do Coordenador" da arte de Halloween: x=1152 y=1472 w=1177 h=212 (3723x1845).
    expect(cta.style.left).toBe('30.94%')
    expect(cta.style.top).toBe('79.78%')
    expect(cta.style.width).toBe('31.62%')
    expect(cta.style.height).toBe('11.49%')
  })

  it('coordinatorBannerFor cai no banner padrão nos temas sem variante', () => {
    for (const theme of ['light', 'dim', 'dark'] as const) {
      expect(coordinatorBannerFor(theme)).toEqual(COORDINATOR_BANNER_DEFAULT)
    }
    expect(coordinatorBannerFor('grinch').src).toBe('/banners/grinchhub/coordenador.svg')
    expect(coordinatorBannerFor('anono').src).toBe('/banners/anono/coordenador.svg')
    expect(coordinatorBannerFor('halloween').src).toBe('/banners/halloween/coordenador.svg')
  })

  it('o CTA "Entrar" existe e aponta para /coordenador', () => {
    mockIsCoordinatorMultiUnit.mockReturnValue(true)
    renderBanners()
    const cta = coordinatorCta()
    expect(cta).not.toBeNull()
    expect(cta).toHaveAttribute('href', '/coordenador')
    expect(cta).toHaveAttribute('aria-label', 'Entrar na área de Coordenação')
  })

  it('o CTA é transparente em repouso e cobre só a pílula desenhada no SVG', () => {
    mockIsCoordinatorMultiUnit.mockReturnValue(true)
    renderBanners()
    const cta = coordinatorCta()!
    // Sem texto e sem fundo em repouso: o visual continua sendo o do SVG.
    // O fundo só aparece no hover/clique, como feedback de botão.
    expect(cta.textContent).toBe('')
    expect(cta.className).toContain('cursor-pointer')
    expect(cta.className).toContain('hover:bg-white/15')
    expect(cta.className).toContain('active:scale-[0.97]')
    const classes = cta.className.split(/\s+/)
    expect(classes.some((c) => c.startsWith('bg-'))).toBe(false)
    // Alinhado ao <rect x=279 y=1458 w=1407 h=202> do viewBox 3723x1845.
    expect(cta.style.left).toBe('7.49%')
    expect(cta.style.top).toBe('79.02%')
    expect(cta.style.width).toBe('37.79%')
    expect(cta.style.height).toBe('10.95%')
  })

  it('o CTA é acessível: link real, nome acessível e alvo correto', () => {
    mockIsCoordinatorMultiUnit.mockReturnValue(true)
    renderBanners()
    // O href garante navegação mesmo sem o preventDefault (link nativo).
    const cta = coordinatorCta()!
    expect(cta.tagName).toBe('A')
    expect(cta.getAttribute('href')).toBe('/coordenador')
    // O nome acessível não duplica o texto "Entrar" da arte.
    expect(cta.getAttribute('aria-label')).toBe('Entrar na área de Coordenação')
    expect(cta.getAttribute('aria-hidden')).toBeNull()
  })

  it('usuário comum NÃO recebe o CTA (sem link fantasma para /coordenador)', () => {
    mockIsCoordinatorMultiUnit.mockReturnValue(false)
    renderBanners()
    expect(coordinatorCta()).toBeNull()
    expect(document.querySelector('a[href="/coordenador"]')).toBeNull()
  })

  it('usuário comum (sem o cargo) continua no par do tema — sem vazamento da exceção', () => {
    mockIsCoordinatorMultiUnit.mockReturnValue(false)
    mockTheme.mockReturnValue('dim')
    render(
      <>
        <HomeBanner />
        <HomeBannerSecondary />
      </>,
    )
    const srcs = bannerSrcs()
    expect(srcs).not.toContain('/banners/coordenador.svg')
    expect(srcs).toContain('/banners/tema-2/principal.svg')
  })

  it('todos os usuários mantêm os banners de Ano Novo ao trocar a aparência', () => {
    mockIsCoordinatorMultiUnit.mockReturnValue(false)
    mockTheme.mockReturnValue('light')
    mockSeasonalTheme.mockReturnValue('anono')
    const { rerender } = render(
      <>
        <HomeBanner />
        <HomeBannerSecondary />
      </>,
    )
    expect(bannerSrcs()).toContain('/banners/anono/principal.svg')
    expect(bannerSrcs()).toContain('/banners/anono/secundario.svg')

    mockSeasonalTheme.mockReturnValue(null)
    rerender(
      <>
        <HomeBanner />
        <HomeBannerSecondary />
      </>,
    )
    expect(bannerSrcs()).toContain('/banners/tema-1/principal.svg')
    expect(bannerSrcs()).toContain('/banners/tema-1/secundario.svg')
  })

  it('Coordenador mantém a variante de Ano Novo mesmo com aparência clara', () => {
    mockIsCoordinatorMultiUnit.mockReturnValue(true)
    mockTheme.mockReturnValue('light')
    mockSeasonalTheme.mockReturnValue('anono')
    renderBanners()
    expect(bannerSrcs()).toContain('/banners/anono/coordenador.svg')
    expect(bannerSrcs()).toContain('/banners/anono/secundario.svg')
  })
})

describe('Assets dos temas da Home (paths corretos e completos)', () => {
  const urls = Object.values(HOME_BANNERS_BY_THEME).flatMap((p) => [p.main, p.secondary])

  it.each(urls)('%s existe e é um SVG autocontido', (url) => {
    // Todos os banners da Home (incluindo GrinchHub) usam SVG.
    expect(url).toMatch(/\.svg$/)

    const filePath = resolve(process.cwd(), 'public', url.replace(/^\//, ''))
    const content = readFileSync(filePath, 'utf8')
    expect(content).toMatch(/<svg[^>]*viewBox="/)
    expect(content).toContain('base64')
    expect(content).not.toMatch(/<image[^>]*href="http/)
  })

  it('tema-3 principal: paths renderizáveis possuem fill válido (correção do export)', () => {
    const content = readFileSync(
      resolve(process.cwd(), 'public/banners/tema-3/principal.svg'),
      'utf8',
    )
    // O gradiente correto (branco → #6057B7) foi definido e aplicado.
    expect(content).toContain('id="home_t3_title"')
    expect(content).toContain('fill="url(#home_t3_title)" data-figma-gradient-fill=')
    // Fora de <clipPath>, nenhum path sem fill (o efeito era texto invisível).
    const semClip = content.replace(/<clipPath[\s\S]*?<\/clipPath>/g, '')
    const paths = semClip.match(/<path\b[^>]*\/>/g) ?? []
    expect(paths.length).toBeGreaterThan(0)
    for (const p of paths) {
      expect(p).toContain('fill="')
    }
  })

  it('grinchhub/coordenador.svg existe e é um SVG autocontido', () => {
    const content = readFileSync(
      resolve(process.cwd(), 'public/banners/grinchhub/coordenador.svg'),
      'utf8',
    )
    expect(content).toMatch(/<svg[^>]*viewBox="0 0 3723 1845"/)
    expect(content).toContain('base64')
    expect(content).not.toMatch(/<image[^>]*href="http/)
    expect(content.trimEnd().endsWith('</svg>')).toBe(true)
  })

  it('anono/coordenador.svg existe e é um SVG autocontido', () => {
    const content = readFileSync(
      resolve(process.cwd(), 'public/banners/anono/coordenador.svg'),
      'utf8',
    )
    expect(content).toMatch(/<svg[^>]*viewBox="0 0 3723 1845"/)
    expect(content).toContain('base64')
    expect(content).not.toMatch(/<image[^>]*href="http/)
    expect(content.trimEnd().endsWith('</svg>')).toBe(true)
  })

  it.each([
    'public/banners/halloween/principal.svg',
    'public/banners/halloween/secundario.svg',
    'public/banners/halloween/coordenador.svg',
  ])('%s existe e é um SVG autocontido', (path) => {
    const content = readFileSync(resolve(process.cwd(), path), 'utf8')
    expect(content).toMatch(/<svg[^>]*viewBox="/)
    expect(content).toContain('base64')
    expect(content).not.toMatch(/<image[^>]*href="http/)
    expect(content.trimEnd().endsWith('</svg>')).toBe(true)
  })

  it('coordenador.svg existe e é um SVG autocontido (asset oficial, não reconstruído)', () => {
    const content = readFileSync(
      resolve(process.cwd(), 'public/banners/coordenador.svg'),
      'utf8',
    )
    expect(content).toMatch(/<svg[^>]*viewBox="/)
    expect(content).toContain('base64')
    expect(content).not.toMatch(/<image[^>]*href="http/)
    expect(content.trimEnd().endsWith('</svg>')).toBe(true)
  })
})
