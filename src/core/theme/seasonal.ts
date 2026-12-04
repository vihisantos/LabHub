import type { Accent, ThemeVariant } from '../auth/types'

/**
 * Fuso de referência da regra sazonal do GrinchHub.
 *
 * A janela é sempre 1º a 31 de dezembro, inclusive, neste fuso — em qualquer
 * ano e sem depender de deploy: o cálculo é feito a partir do relógio atual.
 */
export const SEASONAL_TIME_ZONE = 'America/Sao_Paulo'

/** Mensagem divertida exibida ao tentar escolher um tema confiscado. */
export const GRINCH_SEASON_BLOCKED_MESSAGE =
  'O Grinch confiscou este tema! 🎄 Só o GrinchHub escapa em dezembro — volte em janeiro para recuperar o seu.'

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

/** Durante a temporada, apenas o GrinchHub continua selecionável. */
export function isThemeSelectable(theme: ThemeVariant, now: Date = new Date()): boolean {
  return theme === 'grinch' || !isGrinchSeasonActive(now)
}

/**
 * Tema efetivamente aplicado. Durante dezembro o GrinchHub assume o visual,
 * mas `preferred` (a preferência salva) não é alterada e volta a valer em
 * janeiro.
 */
export function effectiveTheme(preferred: ThemeVariant, now: Date = new Date()): ThemeVariant {
  return isGrinchSeasonActive(now) ? 'grinch' : preferred
}


/** Mensagem exibida quando uma cor de destaque está confiscada. */
export const GRINCH_ACCENT_BLOCKED_MESSAGE =
  'O Grinch confiscou as cores de destaque! 🎄 Sua cor original volta em janeiro.'

/** Token visual sazonal; não faz parte do tipo/persistência global `Accent`. */
export const GRINCH_ACCENT_TOKEN = 'grinch' as const

/** Durante dezembro, nenhuma cor permanente pode ser selecionada. */
export function isAccentSelectable(now: Date = new Date()): boolean {
  return !isGrinchSeasonActive(now)
}

/** Cor aplicada ao DOM sem alterar a preferência permanente salva. */
export function effectiveAccent(preferred: Accent, now: Date = new Date()): Accent | typeof GRINCH_ACCENT_TOKEN {
  return isGrinchSeasonActive(now) ? GRINCH_ACCENT_TOKEN : preferred
}
