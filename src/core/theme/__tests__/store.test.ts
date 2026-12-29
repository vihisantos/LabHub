import { beforeEach, describe, expect, it, vi } from 'vitest'
import { themeStore } from '../store'

describe('themeStore — accent sazonal', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-01T12:00:00Z'))
    document.documentElement.removeAttribute('data-accent')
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

  it('aplica o tema Ano Novo e preserva a preferência permanente no estado do usuário', () => {
    vi.setSystemTime(new Date('2026-12-30T15:00:00Z'))

    themeStore.hydrate('light', 'blue')

    expect(themeStore.getState()).toEqual({ theme: 'anono', accent: 'blue' })
    expect(document.documentElement.getAttribute('data-accent')).toBe('anono')
    expect(document.documentElement.classList.contains('anono')).toBe(true)
    expect(document.documentElement.classList.contains('light')).toBe(false)
    expect(document.documentElement.classList.contains('grinch')).toBe(false)
  })

  it('bloqueia troca de aparência no Ano Novo e mantém o dourado sem preview', () => {
    vi.setSystemTime(new Date('2027-01-05T15:00:00Z'))
    themeStore.hydrate('dark', 'blue')

    themeStore.apply('light', 'purple')
    expect(themeStore.getState()).toEqual({ theme: 'anono', accent: 'blue' })
    expect(document.documentElement.classList.contains('anono')).toBe(true)
    expect(document.documentElement.getAttribute('data-accent')).toBe('anono')

    themeStore.previewAccent('cyan')
    expect(document.documentElement.getAttribute('data-accent')).toBe('anono')

    themeStore.resetAccent()
    expect(document.documentElement.getAttribute('data-accent')).toBe('anono')
  })

  it('ativa Halloween pelo calendário e bloqueia aparência e cor permanentes', () => {
    vi.setSystemTime(new Date('2026-10-31T15:00:00Z'))

    themeStore.hydrate('dark', 'blue')

    expect(themeStore.getState()).toEqual({ theme: 'halloween', accent: 'blue' })
    expect(document.documentElement.getAttribute('data-accent')).toBe('halloween')
    expect(document.documentElement.classList.contains('halloween')).toBe(true)
    expect(document.documentElement.classList.contains('grinch')).toBe(false)

    themeStore.apply('dark', 'purple')
    expect(themeStore.getState()).toEqual({ theme: 'halloween', accent: 'blue' })
    themeStore.previewAccent('cyan')
    expect(document.documentElement.getAttribute('data-accent')).toBe('halloween')
  })

  it('troca do verde Grinch para o dourado na virada do dia 27', () => {
    vi.setSystemTime(new Date('2026-12-26T15:00:00Z'))
    themeStore.hydrate('dark', 'blue')
    expect(document.documentElement.getAttribute('data-accent')).toBe('grinch')

    vi.setSystemTime(new Date('2026-12-27T15:00:00Z'))
    // A troca de evento preserva a aparência permanente escolhida.
    themeStore.setState({ theme: 'dark' })

    expect(themeStore.getState().theme).toBe('anono')
    expect(document.documentElement.getAttribute('data-accent')).toBe('anono')
    expect(document.documentElement.classList.contains('grinch')).toBe(false)
  })
})
