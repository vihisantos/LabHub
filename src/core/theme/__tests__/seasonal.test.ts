import { describe, it, expect } from 'vitest'
import {
  SEASONAL_TIME_ZONE,
  effectiveAccent,
  effectiveTheme,
  isAccentSelectable,
  isGrinchSeasonActive,
  isThemeSelectable,
  monthInSaoPaulo,
} from '../seasonal'
import type { ThemePreference } from '../../auth/types'

const ALL_THEMES: ThemePreference[] = ['dark', 'dim', 'light']

/** Instante UTC correspondente a uma data/hora de São Paulo (UTC-3). */
function saoPaulo(year: number, month: number, day: number, hour = 12): Date {
  return new Date(Date.UTC(year, month - 1, day, hour + 3))
}

describe('seasonal — janela do GrinchHub', () => {
  it('usa o fuso America/Sao_Paulo como referência', () => {
    expect(SEASONAL_TIME_ZONE).toBe('America/Sao_Paulo')
  })

  it('fica inativo em 30 de novembro', () => {
    expect(isGrinchSeasonActive(saoPaulo(2026, 11, 30, 23))).toBe(false)
    expect(monthInSaoPaulo(saoPaulo(2026, 11, 30, 23))).toBe(11)
  })

  it('ativa em 1º de dezembro', () => {
    expect(isGrinchSeasonActive(saoPaulo(2026, 12, 1, 0))).toBe(true)
    expect(monthInSaoPaulo(saoPaulo(2026, 12, 1, 0))).toBe(12)
  })

  it('permanece ativo em 15 de dezembro', () => {
    expect(isGrinchSeasonActive(saoPaulo(2026, 12, 15, 12))).toBe(true)
  })

  it('permanece ativo no último segundo de 31 de dezembro', () => {
    const lastSecond = new Date('2026-12-31T23:59:59-03:00')
    expect(isGrinchSeasonActive(lastSecond)).toBe(true)
  })

  it('desativa em 1º de janeiro', () => {
    expect(isGrinchSeasonActive(saoPaulo(2027, 1, 1, 0))).toBe(false)
    expect(monthInSaoPaulo(saoPaulo(2027, 1, 1, 0))).toBe(1)
  })

  it('funciona todos os anos, inclusive em ano bissexto, sem deploy', () => {
    for (const year of [2026, 2027, 2028, 2030, 2035]) {
      expect(isGrinchSeasonActive(saoPaulo(year, 12, 1, 0))).toBe(true)
      expect(isGrinchSeasonActive(saoPaulo(year, 12, 31, 23))).toBe(true)
      expect(isGrinchSeasonActive(saoPaulo(year, 11, 30, 23))).toBe(false)
      expect(isGrinchSeasonActive(saoPaulo(year + 1, 1, 1, 0))).toBe(false)
    }
  })

  it('respeita a fronteira de fuso: 2h UTC de 1º/dez ainda é 30/nov em São Paulo', () => {
    // 2026-12-01T02:59:59Z = 2026-11-30T23:59:59 em São Paulo (UTC-3)
    expect(isGrinchSeasonActive(new Date('2026-12-01T02:59:59Z'))).toBe(false)
    // 2026-12-01T03:00:00Z = 2026-12-01T00:00:00 em São Paulo
    expect(isGrinchSeasonActive(new Date('2026-12-01T03:00:00Z'))).toBe(true)
  })

  it('respeita a fronteira de fuso na virada do ano', () => {
    // 2027-01-01T02:59:59Z = 2026-12-31T23:59:59 em São Paulo
    expect(isGrinchSeasonActive(new Date('2027-01-01T02:59:59Z'))).toBe(true)
    // 2027-01-01T03:00:00Z = 2027-01-01T00:00:00 em São Paulo
    expect(isGrinchSeasonActive(new Date('2027-01-01T03:00:00Z'))).toBe(false)
  })
})

describe('seasonal — temas selecionáveis', () => {
  it('fora de dezembro todas as aparências permanentes continuam selecionáveis', () => {
    const now = saoPaulo(2026, 6, 25)
    for (const theme of ALL_THEMES) {
      expect(isThemeSelectable(theme, now)).toBe(true)
    }
  })

  it('respeita também um evento ativado manualmente fora do calendário', () => {
    const now = saoPaulo(2026, 6, 15)
    expect(isThemeSelectable('dark', now, true)).toBe(false)
    expect(isAccentSelectable(now, true)).toBe(false)
    expect(effectiveAccent('blue', now, true)).toBe('grinch')
  })

  it('em dezembro nenhuma aparência permanente é selecionável', () => {
    const now = saoPaulo(2026, 12, 15)
    expect(isThemeSelectable('dark', now)).toBe(false)
    expect(isThemeSelectable('dim', now)).toBe(false)
    expect(isThemeSelectable('light', now)).toBe(false)
  })
})

describe('seasonal — tema efetivo x preferência salva', () => {
  it('fora de dezembro o tema efetivo é a preferência intacta', () => {
    const now = saoPaulo(2026, 6, 25)
    expect(effectiveTheme('dark', now)).toBe('dark')
    expect(effectiveTheme('dim', now)).toBe('dim')
    expect(effectiveTheme('light', now)).toBe('light')
  })

  it('em dezembro o tema efetivo é GrinchHub para qualquer preferência', () => {
    const now = saoPaulo(2026, 12, 15)
    expect(effectiveTheme('dark', now)).toBe('grinch')
    expect(effectiveTheme('dim', now)).toBe('grinch')
    expect(effectiveTheme('light', now)).toBe('grinch')
  })

  it('em janeiro a preferência original volta a valer automaticamente', () => {
    const dezembro = saoPaulo(2026, 12, 31, 23)
    const janeiro = saoPaulo(2027, 1, 1, 0)
    expect(effectiveTheme('dim', dezembro)).toBe('grinch')
    expect(effectiveTheme('dim', janeiro)).toBe('dim')
  })
})


describe('seasonal — cores de destaque', () => {
  it('fora de dezembro mantém a cor permanente selecionável', () => {
    expect(isAccentSelectable(saoPaulo(2026, 6, 25))).toBe(true)
    expect(effectiveAccent('purple', saoPaulo(2026, 6, 25))).toBe('purple')
  })

  it('em dezembro bloqueia a seleção e aplica verde Grinch sem mudar a preferência', () => {
    const now = saoPaulo(2026, 12, 15)
    expect(isAccentSelectable(now)).toBe(false)
    for (const accent of ['blue', 'emerald', 'cyan', 'purple'] as const) {
      expect(effectiveAccent(accent, now)).toBe('grinch')
    }
  })

  it('restaura a cor original automaticamente em janeiro', () => {
    const december = saoPaulo(2026, 12, 31, 23)
    const january = saoPaulo(2027, 1, 1, 0)
    expect(effectiveAccent('cyan', december)).toBe('grinch')
    expect(isAccentSelectable(january)).toBe(true)
    expect(effectiveAccent('cyan', january)).toBe('cyan')
  })
})
