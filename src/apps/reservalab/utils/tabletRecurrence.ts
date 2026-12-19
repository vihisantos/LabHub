export type TabletRecurrenceType = 'none' | 'weekly' | 'monthly'

function parseDateKey(value: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(year, month - 1, day, 12)
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null
  return { year, month, day }
}

function dateKey(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** Final date of the six-month recurrence window, preserving the starting day when possible. */
export function getTabletRecurrenceEndDate(startDate: string): string {
  const parsed = parseDateKey(startDate)
  if (!parsed) throw new Error('Data inicial inválida')
  const monthIndex = parsed.month - 1 + 6
  const year = parsed.year + Math.floor(monthIndex / 12)
  const month = (monthIndex % 12) + 1
  const lastDay = new Date(year, month, 0, 12).getDate()
  return dateKey(year, month, Math.min(parsed.day, lastDay))
}

/**
 * Generates independent reservation dates for a six-month series.
 * Monthly dates that do not exist (for example, the 31st in February) are skipped.
 */
export function generateTabletRecurrenceDates(
  startDate: string,
  recurrence: TabletRecurrenceType,
): string[] {
  const start = parseDateKey(startDate)
  if (!start) throw new Error('Data inicial inválida')
  if (recurrence === 'none') return [startDate]

  const endDate = getTabletRecurrenceEndDate(startDate)
  const dates: string[] = []

  if (recurrence === 'weekly') {
    const cursor = new Date(start.year, start.month - 1, start.day, 12)
    while (dateKey(cursor.getFullYear(), cursor.getMonth() + 1, cursor.getDate()) <= endDate) {
      dates.push(dateKey(cursor.getFullYear(), cursor.getMonth() + 1, cursor.getDate()))
      cursor.setDate(cursor.getDate() + 7)
    }
    return dates
  }

  for (let offset = 0; offset <= 6; offset++) {
    const monthIndex = start.month - 1 + offset
    const year = start.year + Math.floor(monthIndex / 12)
    const month = (monthIndex % 12) + 1
    const lastDay = new Date(year, month, 0, 12).getDate()
    if (start.day <= lastDay) dates.push(dateKey(year, month, start.day))
  }
  return dates
}
