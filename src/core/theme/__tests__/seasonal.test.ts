import { describe, it, expect } from 'vitest'
import {
  SEASONAL_TIME_ZONE,
  effectiveAccent,
  effectiveTheme,
  isAccentSelectable,
  isGrinchSeasonActive,
  isHalloweenSeasonActive,
  isNewYearSeasonActive,
  isSeasonalWindowActive,
  isThemeSelectable,
  monthInSaoPaulo,
  seasonalThemeForDate,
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

  it('permanece ativo no último segundo de 26 de dezembro', () => {
    const lastSecond = new Date('2026-12-26T23:59:59-03:00')
    expect(isGrinchSeasonActive(lastSecond)).toBe(true)
  })

  it('desativa em 27 de dezembro, quando o Ano Novo assume', () => {
    expect(isGrinchSeasonActive(saoPaulo(2026, 12, 27, 0))).toBe(false)
    expect(isGrinchSeasonActive(saoPaulo(2026, 12, 31, 23))).toBe(false)
    expect(isGrinchSeasonActive(saoPaulo(2027, 1, 1, 0))).toBe(false)
    expect(monthInSaoPaulo(saoPaulo(2027, 1, 1, 0))).toBe(1)
  })

  it('funciona todos os anos, inclusive em ano bissexto, sem deploy', () => {
    for (const year of [2026, 2027, 2028, 2030, 2035]) {
      expect(isGrinchSeasonActive(saoPaulo(year, 12, 1, 0))).toBe(true)
      expect(isGrinchSeasonActive(saoPaulo(year, 12, 26, 23))).toBe(true)
      expect(isGrinchSeasonActive(saoPaulo(year, 12, 27, 0))).toBe(false)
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

  it('respeita a fronteira de fuso na troca para o Ano Novo', () => {
    // 2026-12-27T02:59:59Z = 2026-12-26T23:59:59 em São Paulo
    expect(isGrinchSeasonActive(new Date('2026-12-27T02:59:59Z'))).toBe(true)
    // 2026-12-27T03:00:00Z = 2026-12-27T00:00:00 em São Paulo
    expect(isGrinchSeasonActive(new Date('2026-12-27T03:00:00Z'))).toBe(false)
  })
})

describe('seasonal — janela do Ano Novo', () => {
  it('fica inativo até 26 de dezembro', () => {
    expect(isNewYearSeasonActive(saoPaulo(2026, 12, 26, 23))).toBe(false)
  })

  it('ativa em 27 de dezembro e cruza a virada do ano', () => {
    expect(isNewYearSeasonActive(saoPaulo(2026, 12, 27, 0))).toBe(true)
    expect(isNewYearSeasonActive(saoPaulo(2026, 12, 31, 23))).toBe(true)
    expect(isNewYearSeasonActive(saoPaulo(2027, 1, 1, 0))).toBe(true)
    expect(isNewYearSeasonActive(saoPaulo(2027, 1, 5, 12))).toBe(true)
  })

  it('permanece ativo no último segundo de 10 de janeiro', () => {
    expect(isNewYearSeasonActive(new Date('2027-01-10T23:59:59-03:00'))).toBe(true)
  })

  it('desativa em 11 de janeiro', () => {
    expect(isNewYearSeasonActive(saoPaulo(2027, 1, 11, 0))).toBe(false)
    expect(isNewYearSeasonActive(saoPaulo(2027, 6, 25))).toBe(false)
  })

  it('funciona todos os anos sem deploy', () => {
    for (const year of [2026, 2027, 2028, 2030, 2035]) {
      expect(isNewYearSeasonActive(saoPaulo(year, 12, 27, 0))).toBe(true)
      expect(isNewYearSeasonActive(saoPaulo(year + 1, 1, 10, 23))).toBe(true)
      expect(isNewYearSeasonActive(saoPaulo(year + 1, 1, 11, 0))).toBe(false)
      expect(isNewYearSeasonActive(saoPaulo(year, 12, 26, 23))).toBe(false)
    }
  })

  it('respeita a fronteira de fuso no fim da janela', () => {
    // 2027-01-11T02:59:59Z = 2027-01-10T23:59:59 em São Paulo
    expect(isNewYearSeasonActive(new Date('2027-01-11T02:59:59Z'))).toBe(true)
    // 2027-01-11T03:00:00Z = 2027-01-11T00:00:00 em São Paulo
    expect(isNewYearSeasonActive(new Date('2027-01-11T03:00:00Z'))).toBe(false)
  })
})

describe('seasonal — janela do Halloween', () => {
  it('abre em 25 de outubro e fecha depois do dia 31', () => {
    expect(isHalloweenSeasonActive(saoPaulo(2026, 10, 24, 23))).toBe(false)
    expect(isHalloweenSeasonActive(saoPaulo(2026, 10, 25, 0))).toBe(true)
    expect(isHalloweenSeasonActive(saoPaulo(2026, 10, 31, 23))).toBe(true)
    expect(isHalloweenSeasonActive(saoPaulo(2026, 11, 1, 0))).toBe(false)
    expect(isHalloweenSeasonActive(saoPaulo(2026, 10, 1, 12))).toBe(false)
  })

  it('funciona todos os anos sem deploy', () => {
    for (const year of [2026, 2027, 2028, 2030, 2035]) {
      expect(isHalloweenSeasonActive(saoPaulo(year, 10, 25, 0))).toBe(true)
      expect(isHalloweenSeasonActive(saoPaulo(year, 10, 31, 23))).toBe(true)
      expect(isHalloweenSeasonActive(saoPaulo(year, 11, 1, 0))).toBe(false)
      expect(isHalloweenSeasonActive(saoPaulo(year, 10, 24, 23))).toBe(false)
    }
  })

  it('respeita a fronteira de fuso na abertura', () => {
    // 2026-10-25T02:59:59Z = 2026-10-24T23:59:59 em São Paulo
    expect(isHalloweenSeasonActive(new Date('2026-10-25T02:59:59Z'))).toBe(false)
    // 2026-10-25T03:00:00Z = 2026-10-25T00:00:00 em São Paulo
    expect(isHalloweenSeasonActive(new Date('2026-10-25T03:00:00Z'))).toBe(true)
  })
})

describe('seasonal — tema do calendário', () => {
  it('resolve grinch, anono, halloween e nenhum fora das janelas', () => {
    expect(seasonalThemeForDate(saoPaulo(2026, 12, 20))).toBe('grinch')
    expect(seasonalThemeForDate(saoPaulo(2026, 12, 28))).toBe('anono')
    expect(seasonalThemeForDate(saoPaulo(2027, 1, 3))).toBe('anono')
    expect(seasonalThemeForDate(saoPaulo(2026, 10, 31))).toBe('halloween')
    expect(seasonalThemeForDate(saoPaulo(2027, 1, 15))).toBeNull()
    expect(seasonalThemeForDate(saoPaulo(2026, 6, 25))).toBeNull()
  })

  it('a janela sazonal cobre os dois eventos sem buraco entre eles', () => {
    expect(isSeasonalWindowActive(saoPaulo(2026, 12, 26, 23))).toBe(true)
    expect(isSeasonalWindowActive(saoPaulo(2026, 12, 27, 0))).toBe(true)
    expect(isSeasonalWindowActive(saoPaulo(2027, 1, 10, 23))).toBe(true)
    expect(isSeasonalWindowActive(saoPaulo(2027, 1, 11, 0))).toBe(false)
    expect(isSeasonalWindowActive(saoPaulo(2026, 11, 30, 23))).toBe(false)
  })
})

describe('seasonal — temas selecionáveis', () => {
  it('fora das janelas sazonais todas as aparências permanentes continuam selecionáveis', () => {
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

  it('na janela do GrinchHub nenhuma aparência permanente é selecionável', () => {
    const now = saoPaulo(2026, 12, 15)
    expect(isThemeSelectable('dark', now)).toBe(false)
    expect(isThemeSelectable('dim', now)).toBe(false)
    expect(isThemeSelectable('light', now)).toBe(false)
  })

  it('na janela do Ano Novo o bloqueio continua valendo', () => {
    const now = saoPaulo(2027, 1, 5)
    expect(isThemeSelectable('dark', now)).toBe(false)
    expect(isThemeSelectable('dim', now)).toBe(false)
    expect(isThemeSelectable('light', now)).toBe(false)
    expect(isThemeSelectable('dark', saoPaulo(2027, 1, 11))).toBe(true)
  })

  it('na janela do Halloween o bloqueio vale e libera em 1º de novembro', () => {
    const now = saoPaulo(2026, 10, 31)
    expect(isThemeSelectable('dark', now)).toBe(false)
    expect(isThemeSelectable('dim', now)).toBe(false)
    expect(isThemeSelectable('light', now)).toBe(false)
    expect(isThemeSelectable('dark', saoPaulo(2026, 11, 1))).toBe(true)
  })
})

describe('seasonal — tema efetivo x preferência salva', () => {
  it('fora das janelas o tema efetivo é a preferência intacta', () => {
    const now = saoPaulo(2026, 6, 25)
    expect(effectiveTheme('dark', now)).toBe('dark')
    expect(effectiveTheme('dim', now)).toBe('dim')
    expect(effectiveTheme('light', now)).toBe('light')
  })

  it('de 1º a 26 de dezembro o tema efetivo é GrinchHub para qualquer preferência', () => {
    const now = saoPaulo(2026, 12, 15)
    expect(effectiveTheme('dark', now)).toBe('grinch')
    expect(effectiveTheme('dim', now)).toBe('grinch')
    expect(effectiveTheme('light', now)).toBe('grinch')
  })

  it('de 27 de dezembro a 10 de janeiro o tema efetivo é Ano Novo', () => {
    expect(effectiveTheme('dark', saoPaulo(2026, 12, 28))).toBe('anono')
    expect(effectiveTheme('dim', saoPaulo(2027, 1, 1, 0))).toBe('anono')
    expect(effectiveTheme('light', saoPaulo(2027, 1, 10, 23))).toBe('anono')
  })

  it('em 11 de janeiro a preferência original volta a valer automaticamente', () => {
    const dezembro = saoPaulo(2026, 12, 26, 23)
    const virada = saoPaulo(2026, 12, 27, 0)
    const janeiro = saoPaulo(2027, 1, 11, 0)
    expect(effectiveTheme('dim', dezembro)).toBe('grinch')
    expect(effectiveTheme('dim', virada)).toBe('anono')
    expect(effectiveTheme('dim', janeiro)).toBe('dim')
  })
})


describe('seasonal — cores de destaque', () => {
  it('fora das janelas mantém a cor permanente selecionável', () => {
    expect(isAccentSelectable(saoPaulo(2026, 6, 25))).toBe(true)
    expect(effectiveAccent('purple', saoPaulo(2026, 6, 25))).toBe('purple')
  })

  it('no GrinchHub bloqueia a seleção e aplica verde Grinch sem mudar a preferência', () => {
    const now = saoPaulo(2026, 12, 15)
    expect(isAccentSelectable(now)).toBe(false)
    for (const accent of ['blue', 'emerald', 'cyan', 'purple'] as const) {
      expect(effectiveAccent(accent, now)).toBe('grinch')
    }
  })

  it('no Ano Novo bloqueia a seleção e aplica o dourado', () => {
    const now = saoPaulo(2026, 12, 30)
    expect(isAccentSelectable(now)).toBe(false)
    for (const accent of ['blue', 'emerald', 'cyan', 'purple'] as const) {
      expect(effectiveAccent(accent, now)).toBe('anono')
    }
    expect(effectiveAccent('cyan', saoPaulo(2027, 1, 8))).toBe('anono')
  })

  it('no Halloween bloqueia a seleção, aplica o laranja e restaura em 1º de novembro', () => {
    const now = saoPaulo(2026, 10, 31)
    expect(isAccentSelectable(now)).toBe(false)
    for (const accent of ['blue', 'emerald', 'cyan', 'purple'] as const) {
      expect(effectiveAccent(accent, now)).toBe('halloween')
    }
    expect(effectiveTheme('dim', now)).toBe('halloween')
    expect(isAccentSelectable(saoPaulo(2026, 11, 1))).toBe(true)
    expect(effectiveAccent('cyan', saoPaulo(2026, 11, 1))).toBe('cyan')
    expect(effectiveTheme('dim', saoPaulo(2026, 11, 1))).toBe('dim')
  })

  it('restaura a cor original automaticamente em 11 de janeiro', () => {
    const december = saoPaulo(2026, 12, 26, 23)
    const newYear = saoPaulo(2027, 1, 10, 23)
    const january = saoPaulo(2027, 1, 11, 0)
    expect(effectiveAccent('cyan', december)).toBe('grinch')
    expect(effectiveAccent('cyan', newYear)).toBe('anono')
    expect(isAccentSelectable(january)).toBe(true)
    expect(effectiveAccent('cyan', january)).toBe('cyan')
  })
})
