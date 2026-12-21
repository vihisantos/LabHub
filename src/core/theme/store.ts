// Global theme store — single source of truth for theme state
// Used by both applyUserPreferences() (non-React) and ThemeContext (React)

import type { Accent, ThemePreference, ThemeVariant } from '../auth/types'
import { effectiveAccent, isAccentSelectable, seasonalAccentToken } from './seasonal'
import { isSupportedSeasonalTheme } from './seasonalResolver'
import { seasonalThemeService } from './seasonalThemeService'

export interface ThemeState {
  theme: ThemeVariant
  accent: Accent
}

type Listener = (state: ThemeState) => void

let state: ThemeState = { theme: 'dark', accent: 'blue' }
const listeners = new Set<Listener>()

function hasSeasonalTheme(): boolean {
  return seasonalThemeService.hasActiveTheme()
}

/** O Ano Novo preserva a aparência escolhida; GrinchHub e demais eventos a travam. */
function locksAppearance(): boolean {
  const activeTheme = seasonalThemeService.getState().activeTheme
  return activeTheme !== null && activeTheme !== 'anono'
}

function applyToDom(theme: ThemeVariant, accent: Accent) {
  const root = document.documentElement
  root.classList.toggle('dark', theme === 'dark')
  root.classList.toggle('dim', theme === 'dim')
  root.classList.toggle('light', theme === 'light')
  root.classList.toggle('grinch', theme === 'grinch')
  root.classList.toggle('anono', theme === 'anono')
  root.classList.toggle('halloween', theme === 'halloween')
  root.setAttribute(
    'data-accent',
    isSupportedSeasonalTheme(theme)
      ? seasonalAccentToken(theme)
      : effectiveAccent(accent, new Date(), hasSeasonalTheme(), seasonalThemeService.getState().activeTheme),
  )
}

export const themeStore = {
  getState: (): ThemeState => ({ ...state }),

  setState: (partial: Partial<ThemeState>) => {
    // O store também é uma barreira: chamadas diretas não substituem a
    // aparência durante eventos que a travam; a cor permanece bloqueada
    // durante qualquer evento sazonal.
    const seasonalTheme = seasonalThemeService.getState().activeTheme
    const theme = locksAppearance() ? seasonalTheme ?? state.theme : partial.theme ?? state.theme
    const accent = isAccentSelectable(new Date(), hasSeasonalTheme()) ? (partial.accent ?? state.accent) : state.accent
    state = { ...state, ...partial, theme, accent }
    applyToDom(state.theme, state.accent)
    listeners.forEach((fn) => fn(state))
  },

  /**
   * Hydrates the saved preferences from the authenticated profile.
   * Unlike user-driven apply(), this must retain the real saved accent in
   * memory during seasonal events so it can be restored when the event ends.
   * The DOM still receives the effective seasonal accent.
   */
  hydrate: (theme: ThemeVariant, accent: Accent) => {
    const seasonalTheme = seasonalThemeService.getState().activeTheme
    state = { theme: locksAppearance() ? seasonalTheme ?? theme : theme, accent }
    applyToDom(state.theme, accent)
    listeners.forEach((fn) => fn(state))
  },

  /** Applies a user-selected theme + accent, respecting seasonal locks. */
  apply: (theme: ThemePreference, accent: Accent) => {
    const seasonalTheme = seasonalThemeService.getState().activeTheme
    const effectiveTheme = locksAppearance() ? seasonalTheme ?? state.theme : theme
    const effectivePreference = isAccentSelectable(new Date(), hasSeasonalTheme()) ? accent : state.accent
    state = { theme: effectiveTheme, accent: effectivePreference }
    applyToDom(effectiveTheme, effectivePreference)
    listeners.forEach((fn) => fn(state))
  },

  /** Preview an accent temporarily without persisting */
  previewAccent: (accent: Accent) => {
    // A prévia funciona normalmente fora de eventos e nunca contorna
    // o bloqueio de destaque sazonal.
    if (!hasSeasonalTheme()) {
      document.documentElement.setAttribute(
        'data-accent',
        isSupportedSeasonalTheme(state.theme) ? seasonalAccentToken(state.theme) : accent,
      )
      return
    }

    const seasonalTheme = seasonalThemeService.getState().activeTheme
    document.documentElement.setAttribute(
      'data-accent',
      seasonalTheme ? seasonalAccentToken(seasonalTheme) : state.accent,
    )
  },

  /** Reset accent back to the stored value */
  resetAccent: () => {
    document.documentElement.setAttribute(
      'data-accent',
      isSupportedSeasonalTheme(state.theme)
        ? seasonalAccentToken(state.theme)
        : effectiveAccent(state.accent, new Date(), hasSeasonalTheme(), seasonalThemeService.getState().activeTheme),
    )
  },

  subscribe: (fn: Listener) => {
    listeners.add(fn)
    return () => {
      listeners.delete(fn)
    }
  },
}
