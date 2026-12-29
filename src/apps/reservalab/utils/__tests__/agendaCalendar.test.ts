import { describe, expect, it } from 'vitest'
import { layoutOverlappingAgendaEvents, suggestAvailableSlots } from '../agendaCalendar'

const now = new Date(2026, 11, 1, 6, 0)

describe('suggestAvailableSlots', () => {
  it('ignora horários bloqueados para manutenção', () => {
    const slots = suggestAvailableSlots(
      '2026-12-23',
      60,
      ['LAB01'],
      [],
      now,
      3,
      [{
        starts_on: '2026-12-23',
        ends_on: '2026-12-23',
        horario_inicio: '07:00:00',
        horario_fim: '10:00:00',
        labs: ['LAB01'],
        status: 'ativa',
      }],
    )
    expect(slots[0]).toEqual({ start: '10:00', end: '11:00' })
  })

  it('respeita dias da semana de bloqueios recorrentes', () => {
    const block = {
      starts_on: '2026-12-20',
      ends_on: '2026-12-31',
      repeat_until: '2026-12-31',
      repeat_days: [2],
      horario_inicio: '07:00:00',
      horario_fim: '10:00:00',
      labs: ['LAB01'],
      status: 'ativa',
    }
    const tuesday = suggestAvailableSlots('2026-12-22', 60, ['LAB01'], [], now, 1, [block])
    const wednesday = suggestAvailableSlots('2026-12-23', 60, ['LAB01'], [], now, 1, [block])
    expect(tuesday[0]).toEqual({ start: '10:00', end: '11:00' })
    expect(wednesday[0]).toEqual({ start: '07:00', end: '08:00' })
  })

  it('não bloqueia outro laboratório nem bloqueios cancelados', () => {
    const slots = suggestAvailableSlots(
      '2026-12-23',
      60,
      ['LAB01'],
      [],
      now,
      1,
      [
        { starts_on: '2026-12-23', ends_on: '2026-12-23', horario_inicio: '07:00:00', horario_fim: '10:00:00', labs: ['LAB02'], status: 'ativa' },
        { starts_on: '2026-12-23', ends_on: '2026-12-23', horario_inicio: '07:00:00', horario_fim: '10:00:00', labs: ['LAB01'], status: 'cancelada' },
      ],
    )
    expect(slots[0]).toEqual({ start: '07:00', end: '08:00' })
  })
})


describe('layoutOverlappingAgendaEvents', () => {
  it('exibe duas reservas simultâneas em colunas distintas', () => {
    const events = [
      { id: 'lab-1', start: 8, duration: 2 },
      { id: 'lab-2', start: 8, duration: 2 },
    ]
    expect(layoutOverlappingAgendaEvents(events)).toEqual([
      { item: events[0], laneIndex: 0, laneCount: 2 },
      { item: events[1], laneIndex: 1, laneCount: 2 },
    ])
  })

  it('mantém eventos sobrepostos em colunas diferentes e reutiliza coluna após liberar', () => {
    const events = [
      { id: 'longa', start: 8, duration: 2 },
      { id: 'curta-a', start: 8, duration: 1 },
      { id: 'curta-b', start: 9, duration: 1 },
    ]
    const layout = layoutOverlappingAgendaEvents(events)
    expect(layout.map(({ laneIndex, laneCount }) => [laneIndex, laneCount])).toEqual([
      [0, 2], [1, 2], [1, 2],
    ])
  })

  it('não cria colunas extras para reservas em sequência sem sobreposição', () => {
    const events = [
      { id: 'primeira', start: 8, duration: 1 },
      { id: 'segunda', start: 9, duration: 1 },
    ]
    expect(layoutOverlappingAgendaEvents(events).map(({ laneIndex, laneCount }) => [laneIndex, laneCount]))
      .toEqual([[0, 1], [0, 1]])
  })
})
