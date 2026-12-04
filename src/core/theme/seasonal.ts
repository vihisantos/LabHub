import type { ThemeVariant } from '../auth/types'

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
