import type { Accent, ThemePreference, ThemeVariant } from '../auth/types'
import type { SeasonalVisualTheme } from './seasonalResolver'

/**
 * Fuso de referência dos calendários sazonais.
 * Janelas automáticas, todo ano: GrinchHub de 1º a 26 de dezembro e
 * Ano Novo de 27 de dezembro a 10 de janeiro, inclusive.
 */
export const SEASONAL_TIME_ZONE = 'America/Sao_Paulo'

/** Mensagem exibida ao tentar alterar uma aparência durante um evento sazonal. */
export const SEASONAL_THEME_BLOCKED_MESSAGE =
  'Um evento sazonal está ativo! As aparências permanentes voltam quando o evento terminar.'
export const GRINCH_SEASON_BLOCKED_MESSAGE = SEASONAL_THEME_BLOCKED_MESSAGE

const monthDayFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: SEASONAL_TIME_ZONE,
  month: 'numeric',
  day: 'numeric',
})

/** Mês (1–12) e dia (1–31) de `now` no fuso de São Paulo. */
export function monthDayInSaoPaulo(now: Date): { month: number; day: number } {
  const parts = monthDayFormatter.formatToParts(now)
  return {
    month: Number(parts.find((part) => part.type === 'month')?.value),
    day: Number(parts.find((part) => part.type === 'day')?.value),
  }
}

/** Mês (1–12) de `now` no fuso de São Paulo. */
export function monthInSaoPaulo(now: Date): number {
  return monthDayInSaoPaulo(now).month
}

/**
 * Janela do GrinchHub: 1º a 26 de dezembro, no fuso `America/Sao_Paulo`,
 * em qualquer ano. No dia 27 o Ano Novo assume.
 *
 * `now` é injetável para testes determinísticos; em produção usa o instante
 * atual, então a janela abre e fecha sozinha na virada do dia/ano.
 */
export function isGrinchSeasonActive(now: Date = new Date()): boolean {
  const { month, day } = monthDayInSaoPaulo(now)
  return month === 12 && day <= 26
}

/**
 * Janela do Ano Novo: 27 de dezembro a 10 de janeiro, cruzando a virada do
 * ano, no fuso `America/Sao_Paulo`, em qualquer ano.
 */
export function isNewYearSeasonActive(now: Date = new Date()): boolean {
  const { month, day } = monthDayInSaoPaulo(now)
  return (month === 12 && day >= 27) || (month === 1 && day <= 10)
}

/**
 * Janela do Halloween: 25 a 31 de outubro, a última semana do mês, no
 * fuso `America/Sao_Paulo`, em qualquer ano.
 */
export function isHalloweenSeasonActive(now: Date = new Date()): boolean {
  const { month, day } = monthDayInSaoPaulo(now)
  return month === 10 && day >= 25
}

/** Tema sazonal do calendário de fallback, ou `null` fora das janelas habilitadas. */
export function seasonalThemeForDate(now: Date = new Date()): SeasonalVisualTheme | null {
  // Halloween tem os assets prontos, mas só será ativado após sua migration
  // de calendário; até lá, o fallback reconhece apenas GrinchHub e Ano Novo.
  if (isGrinchSeasonActive(now)) return 'grinch'
  if (isNewYearSeasonActive(now)) return 'anono'
  return null
}

/** Alguma janela sazonal do calendário de fallback está aberta. */
export function isSeasonalWindowActive(now: Date = new Date()): boolean {
  return seasonalThemeForDate(now) !== null
}

/** GrinchHub bloqueia a aparência; no Ano Novo ela continua selecionável. */
export function isThemeSelectable(
  _theme: ThemePreference,
  now: Date = new Date(),
  seasonalActive = isSeasonalWindowActive(now),
  seasonalTheme: SeasonalVisualTheme | null = seasonalThemeForDate(now),
): boolean {
  return !seasonalActive || seasonalTheme === 'anono'
}

/**
 * Aparência efetiva no fallback do calendário: GrinchHub a substitui;
 * Ano Novo preserva a aparência escolhida e controla banner/destaque à parte.
 */
export function effectiveTheme(preferred: ThemePreference, now: Date = new Date()): ThemeVariant {
  // Só o GrinchHub substitui a aparência; Ano Novo mantém a escolha pessoal.
  return seasonalThemeForDate(now) === 'grinch' ? 'grinch' : preferred
}


/** Mensagem exibida quando uma cor de destaque está confiscada. */
export const SEASONAL_ACCENT_BLOCKED_MESSAGE =
  'A cor de destaque está bloqueada durante o evento sazonal. Sua preferência original será restaurada quando ele terminar.'
export const GRINCH_ACCENT_BLOCKED_MESSAGE = SEASONAL_ACCENT_BLOCKED_MESSAGE

/** Tokens visuais sazonais; não fazem parte do tipo/persistência global `Accent`. */
export const GRINCH_ACCENT_TOKEN = 'grinch' as const
export const ANONO_ACCENT_TOKEN = 'anono' as const
export const HALLOWEEN_ACCENT_TOKEN = 'halloween' as const

export type SeasonalAccentToken =
  | typeof GRINCH_ACCENT_TOKEN
  | typeof ANONO_ACCENT_TOKEN
  | typeof HALLOWEEN_ACCENT_TOKEN

/** Token de destaque de cada tema sazonal. */
export function seasonalAccentToken(theme: SeasonalVisualTheme): SeasonalAccentToken {
  if (theme === 'anono') return ANONO_ACCENT_TOKEN
  if (theme === 'halloween') return HALLOWEEN_ACCENT_TOKEN
  return GRINCH_ACCENT_TOKEN
}

/** Durante um evento sazonal, nenhuma cor permanente pode ser selecionada. */
export function isAccentSelectable(now: Date = new Date(), seasonalActive = isSeasonalWindowActive(now)): boolean {
  return !seasonalActive
}

/** Cor aplicada ao DOM sem alterar a preferência permanente salva. */
export function effectiveAccent(
  preferred: Accent,
  now: Date = new Date(),
  seasonalActive = isSeasonalWindowActive(now),
  seasonalTheme: SeasonalVisualTheme | null = seasonalThemeForDate(now),
): Accent | SeasonalAccentToken {
  if (!seasonalActive) return preferred
  return seasonalTheme ? seasonalAccentToken(seasonalTheme) : GRINCH_ACCENT_TOKEN
}
