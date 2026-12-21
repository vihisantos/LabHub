import { beforeEach, describe, expect, it, vi } from 'vitest'
import { themeStore } from '../store'

describe('themeStore — accent sazonal', () => {
  beforeEach(() => {
    document.documentElement.removeAttribute('data-accent')
    vi.useRealTimers()
    themeStore.hydrate('dark', 'blue')
  })

  it('aplica verde Grinch no DOM sem substituir a preferência salva', () => {
    vi.setSystemTime(new Date('2026-12-15T15:00:00Z'))

    themeStore.hydrate('dark', 'blue')

    expect(themeStore.getState().accent).toBe('blue')
    expect(document.documentElement.getAttribute('data-accent')).toBe('grinch')
  })

  it('impede uma troca direta para aparência permanente enquanto o evento está ativo', () => {
    vi.setSystemTime(new Date('2026-12-15T15:00:00Z'))
    themeStore.hydrate('dark', 'blue')

    themeStore.apply('dark', 'purple')

    expect(themeStore.getState()).toEqual({ theme: 'grinch', accent: 'blue' })
    expect(document.documentElement.getAttribute('data-accent')).toBe('grinch')
  })

  it('hidrata a preferência salva durante dezembro sem expor outra cor no DOM', () => {
    vi.setSystemTime(new Date('2026-12-15T15:00:00Z'))

    themeStore.hydrate('dark', 'purple')

    expect(themeStore.getState().accent).toBe('purple')
    expect(document.documentElement.getAttribute('data-accent')).toBe('grinch')
  })

  it('restaura a preferência hidratada após o fim das janelas sazonais', () => {
    vi.setSystemTime(new Date('2026-12-15T15:00:00Z'))
    themeStore.hydrate('dark', 'purple')

    // 11 de janeiro: GrinchHub e Ano Novo já terminaram.
    vi.setSystemTime(new Date('2027-01-11T03:00:00Z'))
    // Simula a recomposição do tema feita pelo calendário quando o evento termina.
    themeStore.setState({ theme: 'dark' })
    themeStore.resetAccent()

    expect(themeStore.getState().accent).toBe('purple')
    expect(document.documentElement.getAttribute('data-accent')).toBe('purple')
  })

  it('impede preview e reset de contornarem o bloqueio em dezembro', () => {
    vi.setSystemTime(new Date('2026-12-15T15:00:00Z'))
    themeStore.hydrate('dark', 'blue')

    themeStore.previewAccent('cyan')
    expect(document.documentElement.getAttribute('data-accent')).toBe('grinch')

    themeStore.resetAccent()
    expect(document.documentElement.getAttribute('data-accent')).toBe('grinch')

    themeStore.setState({ accent: 'purple' })
    expect(themeStore.getState().accent).toBe('blue')
    expect(document.documentElement.getAttribute('data-accent')).toBe('grinch')
  })

  it('restaura a preferência original no DOM em janeiro, depois do Ano Novo', () => {
    vi.setSystemTime(new Date('2027-01-11T03:00:00Z'))

    themeStore.apply('dim', 'emerald')

    expect(themeStore.getState().accent).toBe('emerald')
    expect(document.documentElement.getAttribute('data-accent')).toBe('emerald')
  })

  it('mantém a aparência salva e aplica o dourado do Ano Novo no DOM', () => {
    vi.setSystemTime(new Date('2026-12-30T15:00:00Z'))

    themeStore.hydrate('light', 'blue')

    expect(themeStore.getState()).toEqual({ theme: 'light', accent: 'blue' })
    expect(document.documentElement.getAttribute('data-accent')).toBe('anono')
    expect(document.documentElement.classList.contains('anono')).toBe(false)
    expect(document.documentElement.classList.contains('light')).toBe(true)
    expect(document.documentElement.classList.contains('grinch')).toBe(false)
  })

  it('permite trocar aparência no Ano Novo, mas mantém o dourado e bloqueia preview', () => {
    vi.setSystemTime(new Date('2027-01-05T15:00:00Z'))
    themeStore.hydrate('dark', 'blue')

    themeStore.apply('light', 'purple')
    expect(themeStore.getState()).toEqual({ theme: 'light', accent: 'blue' })
    expect(document.documentElement.classList.contains('light')).toBe(true)
    expect(document.documentElement.getAttribute('data-accent')).toBe('anono')

    themeStore.previewAccent('cyan')
    expect(document.documentElement.getAttribute('data-accent')).toBe('anono')

    themeStore.resetAccent()
    expect(document.documentElement.getAttribute('data-accent')).toBe('anono')
  })

  it('não ativa o Halloween pelo calendário enquanto a migration dele não entra', () => {
    // Os assets do Halloween estão prontos, mas a ativação no calendário
    // ficou para depois da migration dele (ver seasonalThemeForDate).
    // Até lá, 31 de outubro é um dia comum: preferência salva vale,
    // sem bloqueio de aparência nem de cor.
    vi.setSystemTime(new Date('2026-10-31T15:00:00Z'))

    themeStore.hydrate('dark', 'blue')

    expect(themeStore.getState()).toEqual({ theme: 'dark', accent: 'blue' })
    expect(document.documentElement.getAttribute('data-accent')).toBe('blue')
    expect(document.documentElement.classList.contains('halloween')).toBe(false)
    expect(document.documentElement.classList.contains('grinch')).toBe(false)

    themeStore.apply('dark', 'purple')
    expect(themeStore.getState()).toEqual({ theme: 'dark', accent: 'purple' })
    themeStore.previewAccent('cyan')
    expect(document.documentElement.getAttribute('data-accent')).toBe('cyan')
  })

  it('troca do verde Grinch para o dourado na virada do dia 27', () => {
    vi.setSystemTime(new Date('2026-12-26T15:00:00Z'))
    themeStore.hydrate('dark', 'blue')
    expect(document.documentElement.getAttribute('data-accent')).toBe('grinch')

    vi.setSystemTime(new Date('2026-12-27T15:00:00Z'))
    // Simula a recomposição do tema feita pelo calendário na troca de evento.
    themeStore.setState({ theme: 'anono' })

    expect(themeStore.getState().theme).toBe('anono')
    expect(document.documentElement.getAttribute('data-accent')).toBe('anono')
    expect(document.documentElement.classList.contains('grinch')).toBe(false)
  })
})
