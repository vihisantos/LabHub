import { describe, expect, it } from 'vitest'
import {
  HOUR_END,
  HOUR_START,
  dateInputValue,
  formatHour,
  getAgendaWeek,
  getDefaultAgendaSlot,
  getWorkspaceLabIds,
  isPastAgendaSlot,
  startOfWeek,
  suggestAvailableSlots,
} from '../../utils/agendaCalendar'

describe('agenda semanal — calendário e régua horária', () => {
  it('monta a semana de segunda a domingo a partir da semana selecionada', () => {
    const monday = startOfWeek(new Date(2026, 11, 23, 15, 30))
    const days = getAgendaWeek(monday)

    expect(days.map((day) => day.label)).toEqual(['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'])
    expect(days.map((day) => dateInputValue(day.date))).toEqual([
      '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24',
      '2026-12-25', '2026-12-26', '2026-12-27',
    ])
  })

  it('mantém a régua horária de 07:00 até 20:00', () => {
    expect(HOUR_START).toBe(7)
    expect(HOUR_END).toBe(20)
    expect(HOUR_END - HOUR_START).toBe(13)
    expect(formatHour(7)).toBe('07:00')
    expect(formatHour(9.5)).toBe('09:30')
    expect(formatHour(13.75)).toBe('13:45')
  })

  it('permite selecionar e mover reservas em intervalos de meia hora', () => {
    expect(formatHour(7.5)).toBe('07:30')
    expect(formatHour(19.5)).toBe('19:30')
    const now = new Date(2026, 11, 22, 19, 10)
    const today = new Date(2026, 11, 22, 12)
    expect(isPastAgendaSlot(today, 19, now)).toBe(false)
    expect(isPastAgendaSlot(today, 19.5, now)).toBe(false)
  })

  it('sugere o próximo horário futuro ao abrir uma nova reserva', () => {
    expect(getDefaultAgendaSlot(new Date(2026, 11, 22, 12, 20))).toEqual({
      date: '2026-12-22', start: '13:00', end: '14:00',
    })
    expect(getDefaultAgendaSlot(new Date(2026, 11, 22, 19, 20))).toEqual({
      date: '2026-12-23', start: '08:00', end: '10:00',
    })
  })

  it('gera os laboratórios configurados por workspace, incluindo campus com quatro salas', () => {
    expect(getWorkspaceLabIds(1)).toEqual(['LAB01'])
    expect(getWorkspaceLabIds(2)).toEqual(['LAB01', 'LAB02'])
    expect(getWorkspaceLabIds(4)).toEqual(['LAB01', 'LAB02', 'LAB03', 'LAB04'])
    expect(getWorkspaceLabIds(0)).toEqual(['LAB01', 'LAB02'])
    expect(getWorkspaceLabIds(99)).toHaveLength(20)
  })

  it('sugere horários livres respeitando duração, laboratórios e solicitações pendentes', () => {
    const now = new Date(2026, 11, 22, 7, 0)
    const slots = suggestAvailableSlots('2026-12-22', 60, ['LAB01'], [
      { data: '2026-12-22', horario_inicio: '07:00', horario_fim: '08:00', labs: ['LAB01'], status: 'ativa' },
      { data: '2026-12-22', horario_inicio: '08:00', horario_fim: '09:00', labs: ['LAB01'], status: 'pendente' },
      { data: '2026-12-22', horario_inicio: '09:00', horario_fim: '10:00', labs: ['LAB02'], status: 'ativa' },
    ], now, 2)

    expect(slots).toEqual([
      { start: '09:00', end: '10:00' },
      { start: '10:00', end: '11:00' },
    ])
  })

  it('não sugere horário em data passada nem quando a duração é inválida', () => {
    const now = new Date(2026, 11, 22, 10, 0)
    expect(suggestAvailableSlots('2026-12-21', 60, ['LAB01'], [], now)).toEqual([])
    expect(suggestAvailableSlots('2026-12-23', 0, ['LAB01'], [], now)).toEqual([])
  })

  it('bloqueia dias e horários passados sem bloquear os próximos horários de hoje', () => {
    const now = new Date(2026, 11, 22, 12, 20)
    expect(isPastAgendaSlot(new Date(2026, 11, 21), 18, now)).toBe(true)
    expect(isPastAgendaSlot(new Date(2026, 11, 22), 12, now)).toBe(true)
    expect(isPastAgendaSlot(new Date(2026, 11, 22), 13, now)).toBe(false)
    expect(isPastAgendaSlot(new Date(2026, 11, 23), 7, now)).toBe(false)
  })
})
