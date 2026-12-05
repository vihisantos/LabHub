import { describe, expect, it } from 'vitest'
import {
  isSeasonalEventInCalendar,
  resolveActiveSeasonalTheme,
  type SeasonalThemeEvent,
} from '../seasonalResolver'

const grinch: SeasonalThemeEvent = {
  id: 'grinchhub',
  label: 'GrinchHub',
  theme_key: 'grinch',
  start_month: 12,
  start_day: 1,
  end_month: 12,
  end_day: 31,
  enabled: true,
}

const automatic = { mode: 'automatic' as const, active_theme_id: null }

function saoPaulo(year: number, month: number, day: number, hour = 12) {
  return new Date(Date.UTC(year, month - 1, day, hour + 3))
}

describe('seasonalResolver', () => {
  it('applies GrinchHub automatically throughout December in São Paulo', () => {
    expect(resolveActiveSeasonalTheme([grinch], automatic, saoPaulo(2026, 12, 1, 0))).toBe('grinch')
    expect(resolveActiveSeasonalTheme([grinch], automatic, saoPaulo(2026, 12, 31, 23))).toBe('grinch')
    expect(resolveActiveSeasonalTheme([grinch], automatic, saoPaulo(2027, 1, 1, 0))).toBeNull()
  })

  it('respects the São Paulo timezone boundary', () => {
    expect(isSeasonalEventInCalendar(grinch, new Date('2026-12-01T02:59:59Z'))).toBe(false)
    expect(isSeasonalEventInCalendar(grinch, new Date('2026-12-01T03:00:00Z'))).toBe(true)
  })

  it('allows a superadmin manual activation outside the calendar', () => {
    const manual = { mode: 'manual' as const, active_theme_id: 'grinchhub' }
    expect(resolveActiveSeasonalTheme([grinch], manual, saoPaulo(2026, 6, 1))).toBe('grinch')
  })

  it('allows a superadmin manual deactivation during the calendar period', () => {
    const manualOff = { mode: 'manual' as const, active_theme_id: null }
    expect(resolveActiveSeasonalTheme([grinch], manualOff, saoPaulo(2026, 12, 15))).toBeNull()
  })

  it('does not activate disabled events, including manual selections', () => {
    const disabled = { ...grinch, enabled: false }
    expect(resolveActiveSeasonalTheme([disabled], automatic, saoPaulo(2026, 12, 15))).toBeNull()
    expect(resolveActiveSeasonalTheme(
      [disabled],
      { mode: 'manual', active_theme_id: 'grinchhub' },
      saoPaulo(2026, 6, 1),
    )).toBeNull()
  })

  it('does not apply an event until its visual theme is supported by the app', () => {
    const unsupported = { ...grinch, id: 'halloween', theme_key: 'halloween' } as unknown as SeasonalThemeEvent
    expect(resolveActiveSeasonalTheme([unsupported], automatic, saoPaulo(2026, 12, 15))).toBeNull()
    expect(resolveActiveSeasonalTheme(
      [unsupported],
      { mode: 'manual', active_theme_id: 'halloween' },
      saoPaulo(2026, 6, 1),
    )).toBeNull()
  })

  it('supports calendar windows crossing New Year', () => {
    const newYear: SeasonalThemeEvent = {
      ...grinch,
      id: 'new-year',
      start_month: 12,
      start_day: 20,
      end_month: 1,
      end_day: 5,
    }
    expect(isSeasonalEventInCalendar(newYear, saoPaulo(2026, 12, 25))).toBe(true)
    expect(isSeasonalEventInCalendar(newYear, saoPaulo(2027, 1, 3))).toBe(true)
    expect(isSeasonalEventInCalendar(newYear, saoPaulo(2027, 1, 6))).toBe(false)
  })
})
