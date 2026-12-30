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
  const currentHour = now.getHours() + now.getMinutes() / 60 + now.getSeconds() / 3600
  return dayKey < todayKey || (dayKey === todayKey && hour <= currentHour)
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

export interface AgendaSlotReservation {
  data: string
  horario_inicio: string
  horario_fim: string
  labs: string[]
  status?: string
}

export interface AgendaSlotBlock {
  starts_on: string
  ends_on: string
  repeat_until?: string | null
  repeat_days?: number[] | null
  horario_inicio: string
  horario_fim: string
  labs: string[]
  status?: string
}

/** Sugere até N janelas futuras livres, considerando reservas ativas e pendentes. */
export function suggestAvailableSlots(
  date: string,
  durationMinutes: number,
  selectedLabs: string[],
  reservations: AgendaSlotReservation[],
  now = new Date(),
  limit = 3,
  blocks: AgendaSlotBlock[] = [],
): Array<{ start: string; end: string }> {
  if (!date || !selectedLabs.length || !Number.isFinite(durationMinutes) || durationMinutes <= 0) return []
  const dayStart = date === dateInputValue(now) ? now.getHours() * 60 + now.getMinutes() : 0
  const isPastDate = date < dateInputValue(now)
  if (isPastDate) return []
  const results: Array<{ start: string; end: string }> = []
  const opening = HOUR_START * 60
  const closing = HOUR_END * 60
  for (let start = opening; start + durationMinutes <= closing; start += 30) {
    if (date === dateInputValue(now) && start <= dayStart) continue
    const end = start + durationMinutes
    const reservationConflict = reservations.some((reservation) => {
      if (reservation.data.slice(0, 10) !== date) return false
      if (reservation.status && !['ativa', 'pendente'].includes(reservation.status)) return false
      if (!reservation.labs.some((lab) => selectedLabs.includes(lab))) return false
      const existingStart = Number(reservation.horario_inicio.slice(0, 2)) * 60
        + Number(reservation.horario_inicio.slice(3, 5))
      const existingEnd = Number(reservation.horario_fim.slice(0, 2)) * 60
        + Number(reservation.horario_fim.slice(3, 5))
      return existingStart < end && existingEnd > start
    })
    const [year, month, day] = date.split('-').map(Number)
    const weekday = new Date(year, month - 1, day).getDay()
    const blockConflict = blocks.some((block) => {
      if (block.status !== 'ativa') return false
      const blockEndDate = block.repeat_until || block.ends_on
      if (date < block.starts_on || date > blockEndDate) return false
      if (block.repeat_days?.length && !block.repeat_days.includes(weekday)) return false
      if (!block.labs.some((lab) => selectedLabs.includes(lab))) return false
      const blockStart = Number(block.horario_inicio.slice(0, 2)) * 60
        + Number(block.horario_inicio.slice(3, 5))
      const blockEnd = Number(block.horario_fim.slice(0, 2)) * 60
        + Number(block.horario_fim.slice(3, 5))
      return blockStart < end && blockEnd > start
    })
    const conflict = reservationConflict || blockConflict
    if (!conflict) {
      results.push({ start: formatHour(start / 60), end: formatHour(end / 60) })
      if (results.length >= limit) break
      // A próxima sugestão começa depois desta janela, evitando opções que se sobrepõem.
      start = Math.max(start, Math.ceil(end / 30) * 30 - 30)
    }
  }
  return results
}

export function getWorkspaceLabIds(count: number | null | undefined): Array<`LAB${string}`> {
  const normalized = Math.max(1, Math.min(20, Math.trunc(Number(count) || 2)))
  return Array.from({ length: normalized }, (_, index) => `LAB${String(index + 1).padStart(2, '0')}` as `LAB${string}`)
}


export interface AgendaEventInterval {
  id: string
  start: number
  duration: number
}

export interface AgendaEventLayout<T extends AgendaEventInterval> {
  item: T
  laneIndex: number
  laneCount: number
}

/**
 * Distribui eventos simultâneos em colunas lado a lado.
 * Intervalos que se sobrepõem nunca compartilham a mesma coluna; colunas
 * liberadas são reutilizadas por eventos posteriores do mesmo agrupamento.
 */
export function layoutOverlappingAgendaEvents<T extends AgendaEventInterval>(
  events: T[],
): AgendaEventLayout<T>[] {
  const sorted = [...events].sort((a, b) => a.start - b.start
    || (b.start + b.duration) - (a.start + a.duration)
    || a.id.localeCompare(b.id))
  const result = new Map<string, AgendaEventLayout<T>>()
  let cluster: T[] = []
  let clusterEnd = Number.NEGATIVE_INFINITY

  const flushCluster = () => {
    if (!cluster.length) return
    const laneEnds: number[] = []
    const assignments: Array<{ item: T; laneIndex: number }> = []
    for (const item of cluster) {
      let laneIndex = laneEnds.findIndex((end) => end <= item.start)
      if (laneIndex < 0) laneIndex = laneEnds.length
      laneEnds[laneIndex] = item.start + item.duration
      assignments.push({ item, laneIndex })
    }
    for (const assignment of assignments) {
      result.set(assignment.item.id, {
        item: assignment.item,
        laneIndex: assignment.laneIndex,
        laneCount: laneEnds.length,
      })
    }
    cluster = []
    clusterEnd = Number.NEGATIVE_INFINITY
  }

  for (const item of sorted) {
    if (cluster.length && item.start >= clusterEnd) flushCluster()
    cluster.push(item)
    clusterEnd = Math.max(clusterEnd, item.start + item.duration)
  }
  flushCluster()
  return events.map((item) => result.get(item.id)!).filter(Boolean)
}
