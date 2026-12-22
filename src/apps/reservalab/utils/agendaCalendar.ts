export const HOUR_START = 7
export const HOUR_END = 20

export const WEEKDAYS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'] as const

export function startOfWeek(date: Date) {
  const value = new Date(date)
  value.setHours(0, 0, 0, 0)
  value.setDate(value.getDate() - ((value.getDay() + 6) % 7))
  return value
}

export function addDays(date: Date, days: number) {
  const value = new Date(date)
  value.setDate(value.getDate() + days)
  return value
}

export function formatDate(date: Date, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat('pt-BR', options).format(date)
}

export function dateInputValue(date: Date) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function formatHour(value: number) {
  const totalMinutes = Math.round(value * 60)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}

export function getAgendaWeek(weekStart: Date) {
  return WEEKDAYS.map((label, index) => ({
    label,
    date: addDays(weekStart, index),
  }))
}

export function isPastAgendaSlot(date: Date, hour: number, now = new Date()) {
  const dayKey = dateInputValue(date)
  const todayKey = dateInputValue(now)
  return dayKey < todayKey || (dayKey === todayKey && hour <= now.getHours())
}

export function getDefaultAgendaSlot(now = new Date()) {
  const nextHour = Math.max(HOUR_START, now.getHours() + 1)
  if (nextHour >= HOUR_END) {
    const tomorrow = addDays(now, 1)
    return {
      date: dateInputValue(tomorrow),
      start: '08:00',
      end: '10:00',
    }
  }
  return {
    date: dateInputValue(now),
    start: formatHour(nextHour),
    end: formatHour(nextHour + 1),
  }
}

/** IDs válidos de laboratórios configurados para um workspace (1–20). */
export function getWorkspaceLabIds(count: number | null | undefined): Array<`LAB${string}`> {
  const normalized = Math.max(1, Math.min(20, Math.trunc(Number(count) || 2)))
  return Array.from({ length: normalized }, (_, index) => `LAB${String(index + 1).padStart(2, '0')}` as `LAB${string}`)
}
