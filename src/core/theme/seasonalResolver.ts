/** Visual sazonal suportado. Um tema só entra no calendário depois que seus tokens existem. */
export type SeasonalVisualTheme = 'grinch' | 'anono' | 'halloween'

const SUPPORTED_SEASONAL_THEMES: readonly SeasonalVisualTheme[] = ['grinch', 'anono', 'halloween']

export function isSupportedSeasonalTheme(themeKey: string): themeKey is SeasonalVisualTheme {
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
  /** Mensagem opcional do bloqueio. GrinchHub mantém sua identidade exclusiva. */
  lock_message?: string | null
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
  return start <= end ? current >= start && current <= end : current >= start || current <= end
}

/** O evento global é sempre determinado exclusivamente pelo calendário. */
export function resolveActiveSeasonalEvent(
  events: SeasonalThemeEvent[],
  now: Date = new Date(),
): SeasonalThemeEvent | null {
  return events.find((event) =>
    event.enabled && isSupportedSeasonalTheme(event.theme_key) && isSeasonalEventInCalendar(event, now),
  ) ?? null
}

export function resolveActiveSeasonalTheme(
  events: SeasonalThemeEvent[],
  now: Date = new Date(),
): SeasonalVisualTheme | null {
  return resolveActiveSeasonalEvent(events, now)?.theme_key ?? null
}
