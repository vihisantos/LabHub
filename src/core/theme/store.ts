// Global theme store — single source of truth for theme state
// Used by both applyUserPreferences() (non-React) and ThemeContext (React)

import type { Accent, ThemePreference, ThemeVariant } from '../auth/types'
import { effectiveAccent, GRINCH_ACCENT_TOKEN, isAccentSelectable } from './seasonal'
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

function applyToDom(theme: ThemeVariant, accent: Accent) {
  const root = document.documentElement
  root.classList.toggle('dark', theme === 'dark')
  root.classList.toggle('dim', theme === 'dim')
  root.classList.toggle('light', theme === 'light')
  root.classList.toggle('grinch', theme === 'grinch')
  root.setAttribute('data-accent', theme === 'grinch' ? GRINCH_ACCENT_TOKEN : effectiveAccent(accent, new Date(), hasSeasonalTheme()))
}

export const themeStore = {
  getState: (): ThemeState => ({ ...state }),

  setState: (partial: Partial<ThemeState>) => {
    // O store também é uma barreira: chamadas diretas não substituem a
    // aparência nem a cor permanentes enquanto um evento sazonal estiver ativo.
    const seasonalTheme = seasonalThemeService.getState().activeTheme
    const theme = hasSeasonalTheme() ? seasonalTheme ?? state.theme : partial.theme ?? state.theme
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
    state = { theme: seasonalTheme ?? theme, accent }
    applyToDom(state.theme, accent)
    listeners.forEach((fn) => fn(state))
  },

  /** Applies a user-selected theme + accent, respecting seasonal locks. */
  apply: (theme: ThemePreference, accent: Accent) => {
    const seasonalTheme = seasonalThemeService.getState().activeTheme
    const effectiveTheme = hasSeasonalTheme() ? seasonalTheme ?? state.theme : theme
    const effectivePreference = isAccentSelectable(new Date(), hasSeasonalTheme()) ? accent : state.accent
    state = { theme: effectiveTheme, accent: effectivePreference }
    applyToDom(effectiveTheme, effectivePreference)
    listeners.forEach((fn) => fn(state))
  },

  /** Preview an accent temporarily without persisting */
  previewAccent: (accent: Accent) => {
    // A prévia nunca pode contornar o bloqueio sazonal.
    document.documentElement.setAttribute(
      'data-accent',
      state.theme !== 'grinch' && isAccentSelectable(new Date(), hasSeasonalTheme()) ? accent : GRINCH_ACCENT_TOKEN,
    )
  },

  /** Reset accent back to the stored value */
  resetAccent: () => {
    document.documentElement.setAttribute('data-accent', (state.theme === 'grinch' ? GRINCH_ACCENT_TOKEN : effectiveAccent(state.accent, new Date(), hasSeasonalTheme())))
  },

  subscribe: (fn: Listener) => {
    listeners.add(fn)
    return () => {
      listeners.delete(fn)
    }
  },
}
