// Global theme store — single source of truth for theme state
// Used by both applyUserPreferences() (non-React) and ThemeContext (React)

import type { Accent, ThemeVariant } from '../auth/types'
import { effectiveAccent, GRINCH_ACCENT_TOKEN, isAccentSelectable } from './seasonal'

export interface ThemeState {
  theme: ThemeVariant
  accent: Accent
}

type Listener = (state: ThemeState) => void

let state: ThemeState = { theme: 'dark', accent: 'blue' }
const listeners = new Set<Listener>()

function applyToDom(theme: ThemeVariant, accent: Accent) {
  const root = document.documentElement
  root.classList.toggle('dark', theme === 'dark')
  root.classList.toggle('dim', theme === 'dim')
  root.classList.toggle('light', theme === 'light')
  root.classList.toggle('grinch', theme === 'grinch')
  root.setAttribute('data-accent', effectiveAccent(accent))
}

export const themeStore = {
  getState: (): ThemeState => ({ ...state }),

  setState: (partial: Partial<ThemeState>) => {
    // O store também é uma barreira: chamadas diretas não substituem a
    // preferência original enquanto o accent sazonal estiver ativo.
    const accent = isAccentSelectable() ? (partial.accent ?? state.accent) : state.accent
    state = { ...state, ...partial, accent }
    applyToDom(state.theme, state.accent)
    listeners.forEach((fn) => fn(state))
  },

  /**
   * Hydrates the saved preferences from the authenticated profile.
   * Unlike user-driven apply(), this must retain the real saved accent in
   * memory during December so it can be restored automatically in January.
   * The DOM still receives the effective seasonal accent.
   */
  hydrate: (theme: ThemeVariant, accent: Accent) => {
    state = { theme, accent }
    applyToDom(theme, accent)
    listeners.forEach((fn) => fn(state))
  },

  /** Applies a user-selected theme + accent, respecting seasonal locks. */
  apply: (theme: ThemeVariant, accent: Accent) => {
    const effectivePreference = isAccentSelectable() ? accent : state.accent
    state = { theme, accent: effectivePreference }
    applyToDom(theme, effectivePreference)
    listeners.forEach((fn) => fn(state))
  },

  /** Preview an accent temporarily without persisting */
  previewAccent: (accent: Accent) => {
    // A prévia nunca pode contornar o bloqueio sazonal.
    document.documentElement.setAttribute(
      'data-accent',
      isAccentSelectable() ? accent : GRINCH_ACCENT_TOKEN,
    )
  },

  /** Reset accent back to the stored value */
  resetAccent: () => {
    document.documentElement.setAttribute('data-accent', effectiveAccent(state.accent))
  },

  subscribe: (fn: Listener) => {
    listeners.add(fn)
    return () => {
      listeners.delete(fn)
    }
  },
}
