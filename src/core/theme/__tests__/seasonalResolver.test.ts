import { describe, expect, it } from 'vitest'
import {
  isSeasonalEventInCalendar,
  isSupportedSeasonalTheme,
  resolveActiveSeasonalEvent,
  resolveActiveSeasonalTheme,
  type SeasonalThemeEvent,
} from '../seasonalResolver'

const grinch: SeasonalThemeEvent = {
  id: 'grinchhub', label: 'GrinchHub', theme_key: 'grinch',
  start_month: 12, start_day: 1, end_month: 12, end_day: 26, enabled: true,
}

const anono: SeasonalThemeEvent = {
  id: 'anono', label: 'Ano Novo', theme_key: 'anono',
  start_month: 12, start_day: 27, end_month: 1, end_day: 10, enabled: true,
  lock_message: 'O ANO NOVO TOMOU CONTA',
}

const halloween: SeasonalThemeEvent = {
  id: 'halloween', label: 'Halloween', theme_key: 'halloween',
  start_month: 10, start_day: 25, end_month: 10, end_day: 31, enabled: true,
  lock_message: 'DOCES OU TRAVESSURAS',
}

function saoPaulo(year: number, month: number, day: number, hour = 12) {
  return new Date(Date.UTC(year, month - 1, day, hour + 3))
}

describe('seasonalResolver — calendário global', () => {
  it('aplica GrinchHub automaticamente de 1º a 26 de dezembro em São Paulo', () => {
    expect(resolveActiveSeasonalTheme([grinch], saoPaulo(2026, 12, 1, 0))).toBe('grinch')
    expect(resolveActiveSeasonalTheme([grinch], saoPaulo(2026, 12, 26, 23))).toBe('grinch')
    expect(resolveActiveSeasonalTheme([grinch], saoPaulo(2026, 12, 27, 0))).toBeNull()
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
    const unsupported = { ...grinch, id: 'carnaval', theme_key: 'carnaval' } as unknown as SeasonalThemeEvent
    expect(resolveActiveSeasonalTheme([unsupported], saoPaulo(2026, 12, 15))).toBeNull()
  })

  it('retorna metadados da mensagem personalizada do evento ativo', () => {
    const custom = { ...grinch, id: 'custom', label: 'Custom', lock_message: 'BLOQUEADO POR EVENTO' }
    expect(resolveActiveSeasonalEvent([custom], saoPaulo(2026, 12, 15))?.lock_message).toBe('BLOQUEADO POR EVENTO')
  })

  it('suporta janelas que atravessam o ano novo', () => {
    const newYear: SeasonalThemeEvent = { ...grinch, id: 'new-year', start_month: 12, start_day: 20, end_month: 1, end_day: 5 }
    expect(isSeasonalEventInCalendar(newYear, saoPaulo(2026, 12, 25))).toBe(true)
    expect(isSeasonalEventInCalendar(newYear, saoPaulo(2027, 1, 3))).toBe(true)
    expect(isSeasonalEventInCalendar(newYear, saoPaulo(2027, 1, 6))).toBe(false)
  })
})

describe('seasonalResolver — Ano Novo', () => {
  it('reconhece anono como visual sazonal suportado', () => {
    expect(isSupportedSeasonalTheme('anono')).toBe(true)
    expect(isSupportedSeasonalTheme('grinch')).toBe(true)
    expect(isSupportedSeasonalTheme('halloween')).toBe(true)
    expect(isSupportedSeasonalTheme('carnaval')).toBe(false)
  })

  it('aplica Ano Novo de 27 de dezembro a 10 de janeiro', () => {
    expect(resolveActiveSeasonalTheme([anono], saoPaulo(2026, 12, 27, 0))).toBe('anono')
    expect(resolveActiveSeasonalTheme([anono], saoPaulo(2026, 12, 31, 23))).toBe('anono')
    expect(resolveActiveSeasonalTheme([anono], saoPaulo(2027, 1, 1, 0))).toBe('anono')
    expect(resolveActiveSeasonalTheme([anono], saoPaulo(2027, 1, 10, 23))).toBe('anono')
    expect(resolveActiveSeasonalTheme([anono], saoPaulo(2027, 1, 11, 0))).toBeNull()
    expect(resolveActiveSeasonalTheme([anono], saoPaulo(2026, 12, 26, 23))).toBeNull()
  })

  it('o GrinchHub entrega a vez ao Ano Novo no dia 27, sem buraco nem sobreposição', () => {
    const events = [grinch, anono]
    expect(resolveActiveSeasonalTheme(events, saoPaulo(2026, 12, 26, 23))).toBe('grinch')
    expect(resolveActiveSeasonalTheme(events, saoPaulo(2026, 12, 27, 0))).toBe('anono')
    expect(resolveActiveSeasonalTheme(events, saoPaulo(2027, 1, 10, 23))).toBe('anono')
    expect(resolveActiveSeasonalTheme(events, saoPaulo(2027, 1, 11, 0))).toBeNull()
  })

  it('expõe a mensagem de bloqueio do Ano Novo', () => {
    expect(resolveActiveSeasonalEvent([anono], saoPaulo(2026, 12, 30))?.lock_message).toBe('O ANO NOVO TOMOU CONTA')
  })
})

describe('seasonalResolver — Halloween', () => {
  it('aplica Halloween de 25 a 31 de outubro', () => {
    expect(resolveActiveSeasonalTheme([halloween], saoPaulo(2026, 10, 24, 23))).toBeNull()
    expect(resolveActiveSeasonalTheme([halloween], saoPaulo(2026, 10, 25, 0))).toBe('halloween')
    expect(resolveActiveSeasonalTheme([halloween], saoPaulo(2026, 10, 31, 23))).toBe('halloween')
    expect(resolveActiveSeasonalTheme([halloween], saoPaulo(2026, 11, 1, 0))).toBeNull()
  })

  it('expõe a mensagem de bloqueio do Halloween', () => {
    expect(resolveActiveSeasonalEvent([halloween], saoPaulo(2026, 10, 31))?.lock_message).toBe('DOCES OU TRAVESSURAS')
  })
})
