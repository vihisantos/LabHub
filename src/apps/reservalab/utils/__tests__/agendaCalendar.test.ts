import { describe, expect, it } from 'vitest'
import { suggestAvailableSlots } from '../agendaCalendar'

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
