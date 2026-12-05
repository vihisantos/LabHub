import type { Accent, ThemePreference, ThemeVariant } from '../auth/types'

/**
 * Fuso de referência dos calendários sazonais.
 * A janela automática do GrinchHub é 1º a 31 de dezembro, inclusive.
 */
export const SEASONAL_TIME_ZONE = 'America/Sao_Paulo'

/** Mensagem exibida ao tentar alterar uma aparência durante um evento sazonal. */
export const SEASONAL_THEME_BLOCKED_MESSAGE =
  'Um evento sazonal está ativo! As aparências permanentes voltam quando o evento terminar.'
export const GRINCH_SEASON_BLOCKED_MESSAGE = SEASONAL_THEME_BLOCKED_MESSAGE

const monthFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: SEASONAL_TIME_ZONE,
  month: 'numeric',
})

/** Mês (1–12) de `now` no fuso de São Paulo. */
export function monthInSaoPaulo(now: Date): number {
  return Number(monthFormatter.format(now))
}

/**
 * Bloqueio sazonal ativo durante todo o mês de dezembro (dias 1 a 31), no
 * fuso `America/Sao_Paulo`, em qualquer ano.
 *
 * `now` é injetável para testes determinísticos; em produção usa o instante
 * atual, então a janela abre e fecha sozinha na virada do mês/ano.
 */
export function isGrinchSeasonActive(now: Date = new Date()): boolean {
  return monthInSaoPaulo(now) === 12
}

/** Nenhuma aparência permanente pode ser escolhida durante um evento sazonal. */
export function isThemeSelectable(
  _theme: ThemePreference,
  now: Date = new Date(),
  seasonalActive = isGrinchSeasonActive(now),
): boolean {
  return !seasonalActive
}

/**
 * Tema efetivamente aplicado como fallback de calendário enquanto a
 * configuração global ainda não foi carregada.
 */
export function effectiveTheme(preferred: ThemePreference, now: Date = new Date()): ThemeVariant {
  return isGrinchSeasonActive(now) ? 'grinch' : preferred
}


/** Mensagem exibida quando uma cor de destaque está confiscada. */
export const SEASONAL_ACCENT_BLOCKED_MESSAGE =
  'A cor de destaque está bloqueada durante o evento sazonal. Sua preferência original será restaurada quando ele terminar.'
export const GRINCH_ACCENT_BLOCKED_MESSAGE = SEASONAL_ACCENT_BLOCKED_MESSAGE

/** Token visual sazonal; não faz parte do tipo/persistência global `Accent`. */
export const GRINCH_ACCENT_TOKEN = 'grinch' as const

/** Durante dezembro, nenhuma cor permanente pode ser selecionada. */
export function isAccentSelectable(now: Date = new Date(), seasonalActive = isGrinchSeasonActive(now)): boolean {
  return !seasonalActive
}

/** Cor aplicada ao DOM sem alterar a preferência permanente salva. */
export function effectiveAccent(
  preferred: Accent,
  now: Date = new Date(),
  seasonalActive = isGrinchSeasonActive(now),
): Accent | typeof GRINCH_ACCENT_TOKEN {
  return seasonalActive ? GRINCH_ACCENT_TOKEN : preferred
}
