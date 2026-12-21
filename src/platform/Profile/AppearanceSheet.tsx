import { useEffect, useState } from 'react'
import { useAuth } from '../../core/auth/AuthContext'
import { authService } from '../../core/auth/service'
import type { Accent, ThemePreference } from '../../core/auth/types'
import { ACCENTS, THEMES, accentColor } from '../../core/theme/constants'
import { seasonalThemeService, type SeasonalThemeState } from '../../core/theme/seasonalThemeService'
import { isSupportedSeasonalTheme } from '../../core/theme/seasonalResolver'
import { themeStore } from '../../core/theme/store'
import { useTheme } from '../../lib/ThemeContext'
import { BottomSheet, SheetHeader } from '../ui/BottomSheet'

interface AppearanceSheetProps {
  open: boolean
  onClose: () => void
}

function SeasonalLock({ message }: { message: string }) {
  return (
    <div
      role="status"
      aria-label={message}
      data-seasonal-lock={message === 'CONFISCADO PELO GRINCH' ? 'grinchhub' : 'event'}
      className="flex min-h-11 w-full items-center justify-center rounded-xl bg-card px-3 text-center text-xs font-semibold tracking-wide text-fg-muted"
      style={{
        backgroundImage: 'repeating-linear-gradient(135deg, transparent 0 6px, color-mix(in srgb, var(--color-fg-muted) 35%, transparent) 6px 8px)',
      }}
    >
      {message}
    </div>
  )
}

export function AppearanceSheet({ open, onClose }: AppearanceSheetProps) {
  const { user } = useAuth()
  const { theme: activeTheme, seasonalActive } = useTheme()
  const [seasonalState, setSeasonalState] = useState<SeasonalThemeState>(() => seasonalThemeService.getState())
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [seasonalEffectsEnabled, setSeasonalEffectsEnabled] = useState(() => {
    try { return window.localStorage.getItem('labhub:seasonal-effects-enabled') === 'true' } catch { return false }
  })

  function toggleSeasonalEffects(enabled: boolean) {
    setSeasonalEffectsEnabled(enabled)
    try {
      window.localStorage.setItem('labhub:seasonal-effects-enabled', String(enabled))
      window.dispatchEvent(new CustomEvent('labhub:seasonal-effects-change', { detail: enabled }))
    } catch {
      setFeedback('Não foi possível salvar essa preferência neste navegador.')
    }
  }

  useEffect(() => seasonalThemeService.subscribe(setSeasonalState), [])

  if (!user) return null
  const currentUser = user

  const activeEvent = seasonalState.activeEvent
  const lockMessage = activeEvent?.id === 'grinchhub'
    ? 'CONFISCADO PELO GRINCH'
    : activeEvent?.lock_message?.trim() || 'BLOQUEADO POR EVENTO'
  const appearanceLocked = seasonalActive && activeEvent?.id !== 'anono'
  const accent = accentColor(currentUser.accent)
  const seasonalChoices = seasonalState.events.filter((event) => event.enabled)

  async function changeTheme(theme: ThemePreference) {
    if (appearanceLocked) return
    setSaving(true)
    setFeedback(null)
    try {
      themeStore.apply(theme, currentUser.accent)
      await authService.updateProfile({
        theme_variant: theme,
        ...(currentUser.is_super_admin && currentUser.seasonal_theme_preference ? { seasonal_theme_preference: null } : {}),
      })
    } catch {
      setFeedback('Não foi possível salvar a aparência.')
    } finally {
      setSaving(false)
    }
  }

  async function changeAccent(nextAccent: Accent) {
    if (seasonalActive) return
    setSaving(true)
    setFeedback(null)
    try {
      await authService.updateProfile({ accent: nextAccent })
    } catch {
      setFeedback('Não foi possível salvar a cor de destaque.')
    } finally {
      setSaving(false)
    }
  }

  async function changePersonalSeasonal(theme: 'grinch' | 'anono' | 'halloween' | null) {
    if (!currentUser.is_super_admin || seasonalActive) return
    setSaving(true)
    setFeedback(null)
    try {
      await authService.updateProfile({ seasonal_theme_preference: theme })
    } catch {
      setFeedback('Não foi possível salvar seu tema sazonal pessoal.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <BottomSheet open={open} onClose={onClose}>
      <SheetHeader title="Aparência" subtitle="Personalize o visual do LabHub" onClose={onClose} />
      <div className="space-y-5 overflow-y-auto px-5 pb-8">
        <section className="rounded-xl bg-card p-4 shadow-[var(--shadow-card)]">
          <h3 className="mb-3 text-sm font-semibold text-fg">Aparência padrão</h3>
          {appearanceLocked ? <SeasonalLock message={lockMessage} /> : (
            <div className="grid grid-cols-3 gap-2">
              {THEMES.map((item) => {
                const Icon = item.icon
                const selected = activeTheme === item.value
                return (
                  <button
                    key={item.value}
                    type="button"
                    disabled={saving}
                    aria-pressed={selected}
                    onClick={() => void changeTheme(item.value)}
                    className={`flex min-h-14 items-center justify-center gap-2 rounded-xl text-sm font-medium ${selected ? 'ring-2 ring-[var(--accent)] bg-[var(--accent)]/10' : 'bg-input text-fg-muted'}`}
                    style={selected ? { color: accent } : undefined}
                  >
                    <Icon size={16} />{item.label}
                  </button>
                )
              })}
            </div>
          )}
        </section>

        <section className="rounded-xl bg-card p-4 shadow-[var(--shadow-card)]">
          <h3 className="mb-3 text-sm font-semibold text-fg">Cores de destaque</h3>
          {seasonalActive ? <SeasonalLock message={lockMessage} /> : (
            <div className="flex flex-wrap gap-3">
              {ACCENTS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  disabled={saving}
                  aria-label={item.label}
                  aria-pressed={currentUser.accent === item.value}
                  title={item.label}
                  onClick={() => void changeAccent(item.value)}
                  onMouseEnter={() => themeStore.previewAccent(item.value)}
                  onMouseLeave={() => themeStore.resetAccent()}
                  className={`h-11 w-11 rounded-full ${currentUser.accent === item.value ? 'ring-2 ring-fg ring-offset-2 ring-offset-card' : ''}`}
                  style={{ backgroundColor: item.color }}
                />
              ))}
            </div>
          )}
        </section>

        <section className="rounded-xl bg-card p-4 shadow-[var(--shadow-card)]">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-fg">Efeitos sazonais</h3>
              <p className="mt-1 text-xs text-fg-muted">Ative o clima visual do tema atual neste dispositivo. Ex.: neve no GrinchHub.</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={seasonalEffectsEnabled}
              aria-label="Ativar efeitos sazonais"
              onClick={() => toggleSeasonalEffects(!seasonalEffectsEnabled)}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-card ${seasonalEffectsEnabled ? 'bg-[var(--accent)]' : 'bg-input'}`}
            >
              <span className={`pointer-events-none absolute left-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-200 ease-out ${seasonalEffectsEnabled ? 'translate-x-5' : 'translate-x-0'}`} />
            </button>
          </div>
        </section>

        <section className="rounded-xl bg-card p-4 shadow-[var(--shadow-card)]">
          <h3 className="mb-1 text-sm font-semibold text-fg">Temas especiais</h3>
          <p className="text-xs text-fg-muted">Escolha um tema permanente para personalizar o LabHub.</p>
          {seasonalActive && <div className="mt-3"><SeasonalLock message={lockMessage} /></div>}
        </section>

        {currentUser.is_super_admin && (
          <section className="rounded-xl bg-card p-4 shadow-[var(--shadow-card)]">
            <h3 className="mb-1 text-sm font-semibold text-fg">Temas sazonais</h3>
            <p className="mb-3 text-xs text-fg-muted">Escolha um tema para usar na sua conta fora da temporada. O calendário global continua automático.</p>
            {seasonalActive ? <SeasonalLock message={lockMessage} /> : (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={saving}
                  aria-pressed={!currentUser.seasonal_theme_preference}
                  onClick={() => void changePersonalSeasonal(null)}
                  className={`min-h-11 w-full rounded-xl px-3 text-left text-sm ${!currentUser.seasonal_theme_preference ? 'ring-2 ring-[var(--accent)] bg-[var(--accent)]/10' : 'bg-input text-fg-muted'}`}
                >
                  Usar minha aparência padrão
                </button>
                {seasonalChoices.map((event) => (
                  <button
                    key={event.id}
                    type="button"
                    disabled={saving || !isSupportedSeasonalTheme(event.theme_key)}
                    aria-pressed={currentUser.seasonal_theme_preference === event.theme_key}
                    onClick={() => isSupportedSeasonalTheme(event.theme_key) && void changePersonalSeasonal(event.theme_key)}
                    className={`min-h-11 w-full rounded-xl px-3 text-left text-sm ${currentUser.seasonal_theme_preference === event.theme_key ? 'ring-2 ring-[var(--accent)] bg-[var(--accent)]/10' : 'bg-input text-fg-muted'} disabled:opacity-50`}
                  >
                    {event.label}{!isSupportedSeasonalTheme(event.theme_key) ? ' · visual ainda não implementado' : ''}
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {feedback && <p role="status" className="rounded-lg bg-red-500/10 p-3 text-xs text-red-500">{feedback}</p>}
      </div>
    </BottomSheet>
  )
}
