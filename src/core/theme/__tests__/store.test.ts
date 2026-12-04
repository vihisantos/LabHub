import { beforeEach, describe, expect, it, vi } from 'vitest'
import { themeStore } from '../store'

describe('themeStore — accent sazonal', () => {
  beforeEach(() => {
    document.documentElement.removeAttribute('data-accent')
    vi.useRealTimers()
  })

  it('aplica verde Grinch no DOM sem substituir a preferência salva', () => {
    vi.setSystemTime(new Date('2026-12-15T15:00:00Z'))

    themeStore.apply('grinch', 'purple')

    expect(themeStore.getState().accent).toBe('blue')
    expect(document.documentElement.getAttribute('data-accent')).toBe('grinch')
  })

  it('impede preview e reset de contornarem o bloqueio em dezembro', () => {
    vi.setSystemTime(new Date('2026-12-15T15:00:00Z'))
    themeStore.apply('grinch', 'blue')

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
