import { describe, expect, it } from 'vitest'
import {
  isSeasonalEventInCalendar,
  resolveActiveSeasonalEvent,
  resolveActiveSeasonalTheme,
  type SeasonalThemeEvent,
} from '../seasonalResolver'

const grinch: SeasonalThemeEvent = {
  id: 'grinchhub', label: 'GrinchHub', theme_key: 'grinch',
  start_month: 12, start_day: 1, end_month: 12, end_day: 31, enabled: true,
}

function saoPaulo(year: number, month: number, day: number, hour = 12) {
  return new Date(Date.UTC(year, month - 1, day, hour + 3))
}

describe('seasonalResolver — calendário global', () => {
  it('aplica GrinchHub automaticamente durante dezembro em São Paulo', () => {
    expect(resolveActiveSeasonalTheme([grinch], saoPaulo(2026, 12, 1, 0))).toBe('grinch')
    expect(resolveActiveSeasonalTheme([grinch], saoPaulo(2026, 12, 31, 23))).toBe('grinch')
    expect(resolveActiveSeasonalTheme([grinch], saoPaulo(2027, 1, 1, 0))).toBeNull()
  })

  it('respeita a virada do dia no fuso de São Paulo', () => {
    expect(isSeasonalEventInCalendar(grinch, new Date('2026-12-01T02:59:59Z'))).toBe(false)
    expect(isSeasonalEventInCalendar(grinch, new Date('2026-12-01T03:00:00Z'))).toBe(true)
  })

  it('não permite ativar evento fora do calendário, mesmo com configuração antiga', () => {
    expect(resolveActiveSeasonalTheme([grinch], saoPaulo(2026, 6, 1))).toBeNull()
  })

  it('não ativa eventos desabilitados', () => {
    expect(resolveActiveSeasonalTheme([{ ...grinch, enabled: false }], saoPaulo(2026, 12, 15))).toBeNull()
  })

  it('não aplica visual que ainda não foi implementado', () => {
    const unsupported = { ...grinch, id: 'halloween', theme_key: 'halloween' } as unknown as SeasonalThemeEvent
    expect(resolveActiveSeasonalTheme([unsupported], saoPaulo(2026, 12, 15))).toBeNull()
  })

  it('retorna metadados da mensagem personalizada do evento ativo', () => {
    const halloween = { ...grinch, id: 'halloween', label: 'Halloween', lock_message: 'BLOQUEADO POR EVENTO' }
    expect(resolveActiveSeasonalEvent([halloween], saoPaulo(2026, 12, 15))?.lock_message).toBe('BLOQUEADO POR EVENTO')
  })

  it('suporta janelas que atravessam o ano novo', () => {
    const newYear: SeasonalThemeEvent = { ...grinch, id: 'new-year', start_month: 12, start_day: 20, end_month: 1, end_day: 5 }
    expect(isSeasonalEventInCalendar(newYear, saoPaulo(2026, 12, 25))).toBe(true)
    expect(isSeasonalEventInCalendar(newYear, saoPaulo(2027, 1, 3))).toBe(true)
    expect(isSeasonalEventInCalendar(newYear, saoPaulo(2027, 1, 6))).toBe(false)
  })
})
