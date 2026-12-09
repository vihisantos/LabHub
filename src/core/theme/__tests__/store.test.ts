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

  it('restaura a preferência hidratada após a virada para janeiro', () => {
    vi.setSystemTime(new Date('2026-12-15T15:00:00Z'))
    themeStore.hydrate('dark', 'purple')

    vi.setSystemTime(new Date('2027-01-01T03:00:00Z'))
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

  it('restaura a preferência original no DOM em janeiro', () => {
    vi.setSystemTime(new Date('2027-01-01T03:00:00Z'))

    themeStore.apply('dim', 'emerald')

    expect(themeStore.getState().accent).toBe('emerald')
    expect(document.documentElement.getAttribute('data-accent')).toBe('emerald')
  })
})
