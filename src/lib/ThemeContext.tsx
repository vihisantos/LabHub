import { createContext, useContext, useEffect, useState, useCallback, type ReactNode } from 'react'
import type { Accent, ThemePreference, ThemeVariant, User } from '../core/auth/types'
import { authService } from '../core/auth/service'
import { useAuth } from '../core/auth/AuthContext'
import { themeStore, type ThemeState } from '../core/theme/store'
import { seasonalThemeService } from '../core/theme/seasonalThemeService'
import type { SeasonalVisualTheme } from '../core/theme/seasonalResolver'
import { useRealtimeSubscription } from './useRealtimeSubscription'

export type { Accent, ThemePreference, ThemeVariant }

interface ThemeContextValue {
  theme: ThemeVariant
  accent: Accent
  setTheme: (t: ThemePreference) => void
  setAccent: (a: Accent) => void
  toggle: () => void
  seasonalActive: boolean
  seasonalTheme: SeasonalVisualTheme | null
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'dark',
  accent: 'emerald',
  setTheme: () => {},
  setAccent: () => {},
  toggle: () => {},
  seasonalActive: false,
  seasonalTheme: null,
})

// eslint-disable-next-line react/only-export-components
export function ThemeProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const userId = user?.id
  const [seasonalActive, setSeasonalActive] = useState(() => seasonalThemeService.hasActiveTheme())
  const [seasonalTheme, setSeasonalTheme] = useState<SeasonalVisualTheme | null>(() => seasonalThemeService.getState().activeTheme)
  const [themeState, setThemeState] = useState<ThemeState>(() => {
    return themeStore.getState()
  })

  // Subscribe to global seasonal configuration. Realtime is primary; the
  // minute refresh also handles calendar boundaries and disconnected clients.
  useEffect(() => {
    if (!userId) return
    const unsubscribe = seasonalThemeService.subscribe((next) => {
      setSeasonalActive(next.activeTheme !== null)
      setSeasonalTheme(next.activeTheme)
      const currentUser = authService.getCurrentUser()
      if (currentUser) {
        const eventLocksAppearance = next.activeTheme !== null && next.activeTheme !== 'anono'
        themeStore.setState({
          theme: eventLocksAppearance
            ? next.activeTheme ?? currentUser.theme_variant
            : currentUser.is_super_admin
              ? currentUser.seasonal_theme_preference ?? currentUser.theme_variant
              : currentUser.theme_variant,
        })
      }
    })
    void seasonalThemeService.refresh().catch((error) => {
      console.warn('[Theme] Failed to load seasonal configuration:', error)
    })
    const calendarTimer = setInterval(() => {
      seasonalThemeService.recompute()
    }, 60000)
    const fallbackRefreshTimer = setInterval(() => {
      void seasonalThemeService.refresh().catch(() => {})
    }, 300000)
    return () => {
      unsubscribe()
      clearInterval(calendarTimer)
      clearInterval(fallbackRefreshTimer)
    }
  }, [userId])

  useRealtimeSubscription<Record<string, unknown>>(
    'seasonal_theme_events',
    '*',
    () => { void seasonalThemeService.refresh().catch(() => {}) },
    { enabled: !!userId },
  )

  // Subscribe to theme store changes (e.g. from applyUserPreferences)
  useEffect(() => {
    const unsub = themeStore.subscribe((newState) => {
      setThemeState(newState)
    })
    return unsub
  }, [])

  // Realtime: re-fetch profile when admin changes this user's theme/accent/role from another device
  useRealtimeSubscription<User>(
    'profiles',
    'UPDATE',
    async (payload) => {
      if (payload.eventType !== 'UPDATE') return
      if (payload.new.id !== userId) return
      await authService.refreshProfile()
    },
    { enabled: !!userId },
  )

  // Fallback: polling — Realtime (Replication) é recurso pago no Supabase, então
  // o sync em tempo real também é coberto por esse polling leve (1 query por PK)
  useEffect(() => {
    if (!userId) return
    // Polling de fallback aumentado para 60s: o realtime continua sendo o canal
    // primário; 15s gerava consultas redundantes a profiles em sessões longas.
    const timer = setInterval(() => {
      authService.refreshProfile()
    }, 60000)
    return () => clearInterval(timer)
  }, [userId])

  const setAccent = useCallback(async (accent: Accent) => {
    if (seasonalThemeService.hasActiveTheme()) return
    try {
      await authService.updateProfile({ accent })
    } catch (e) {
      console.warn('[Theme] Failed to persist accent:', e)
    }
  }, [])

  const shouldClearPersonalSeasonal = Boolean(user?.is_super_admin && user.seasonal_theme_preference)

  const setTheme = useCallback(async (theme: ThemePreference) => {
    // GrinchHub e demais eventos travam a aparência. No Ano Novo, a escolha
    // permanente continua livre; o evento sazonal nunca é salvo no perfil.
    const activeTheme = seasonalThemeService.getState().activeTheme
    if (activeTheme && activeTheme !== 'anono') return
    themeStore.apply(theme, themeState.accent)
    try {
      await authService.updateProfile({
        theme_variant: theme,
        ...(shouldClearPersonalSeasonal ? { seasonal_theme_preference: null } : {}),
      })
    } catch (e) {
      console.warn('[Theme] Failed to persist theme:', e)
    }
  }, [themeState.accent, shouldClearPersonalSeasonal])

  const toggle = useCallback(() => {
    const next = themeState.theme === 'dark' ? 'dim' : themeState.theme === 'dim' ? 'light' : 'dark'
    setTheme(next)
  }, [themeState.theme, setTheme])

  return (
    <ThemeContext.Provider value={{ theme: themeState.theme, accent: themeState.accent, setTheme, setAccent, toggle, seasonalActive, seasonalTheme }}>
      {children}
    </ThemeContext.Provider>
  )
}

// eslint-disable-next-line react/only-export-components
export function useTheme() {
  return useContext(ThemeContext)
}
