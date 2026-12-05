/** Visual sazonal suportado pelo sistema de temas. Novos temas entram aqui
 * quando seus tokens/classes visuais forem adicionados ao produto. */
export type SeasonalVisualTheme = 'grinch'

const SUPPORTED_SEASONAL_THEMES: readonly SeasonalVisualTheme[] = ['grinch']

function isSupportedSeasonalTheme(themeKey: string): themeKey is SeasonalVisualTheme {
  return SUPPORTED_SEASONAL_THEMES.includes(themeKey as SeasonalVisualTheme)
}

export interface SeasonalThemeEvent {
  id: string
  label: string
  theme_key: SeasonalVisualTheme
  start_month: number
  start_day: number
  end_month: number
  end_day: number
  enabled: boolean
}

export interface SeasonalThemeControl {
  mode: 'automatic' | 'manual'
  active_theme_id: string | null
}

export const SEASONAL_TIME_ZONE = 'America/Sao_Paulo'

const datePartsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: SEASONAL_TIME_ZONE,
  month: 'numeric',
  day: 'numeric',
})

function calendarParts(now: Date): { month: number; day: number } {
  const parts = datePartsFormatter.formatToParts(now)
  return {
    month: Number(parts.find((part) => part.type === 'month')?.value),
    day: Number(parts.find((part) => part.type === 'day')?.value),
  }
}

function dayOfYear(month: number, day: number): number {
  const date = new Date(Date.UTC(2024, month - 1, day))
  return Math.floor((date.getTime() - Date.UTC(2024, 0, 1)) / 86_400_000) + 1
}

export function isSeasonalEventInCalendar(
  event: Pick<SeasonalThemeEvent, 'start_month' | 'start_day' | 'end_month' | 'end_day'>,
  now: Date = new Date(),
): boolean {
  const { month, day } = calendarParts(now)
  const current = dayOfYear(month, day)
  const start = dayOfYear(event.start_month, event.start_day)
  const end = dayOfYear(event.end_month, event.end_day)

  // Also supports events that span across New Year's Eve.
  return start <= end ? current >= start && current <= end : current >= start || current <= end
}

/** Resolve the single global seasonal theme. Manual mode is an explicit
 * superadmin override: a selected event forces it on, null forces it off. */
export function resolveActiveSeasonalTheme(
  events: SeasonalThemeEvent[],
  control: SeasonalThemeControl,
  now: Date = new Date(),
): SeasonalVisualTheme | null {
  if (control.mode === 'manual') {
    if (!control.active_theme_id) return null
    const selected = events.find(
      (event) =>
        event.id === control.active_theme_id &&
        event.enabled &&
        isSupportedSeasonalTheme(event.theme_key),
    )
    return selected?.theme_key ?? null
  }

  const active = events.find(
    (event) =>
      event.enabled &&
      isSupportedSeasonalTheme(event.theme_key) &&
      isSeasonalEventInCalendar(event, now),
  )
  return active?.theme_key ?? null
}
