import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  HOUR_END,
  HOUR_START,
  dateInputValue,
  formatHour,
  getAgendaWeek,
  getDefaultAgendaSlot,
  isPastAgendaSlot,
  startOfWeek,
} from '../../utils/agendaCalendar'

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  cancel: vi.fn(),
  can: vi.fn(),
}))

vi.mock('../../../../core/workspaces/WorkspaceContext', () => ({
  useWorkspace: () => ({ workspace: { id: 'ws-1', name: 'Piracicaba' } }),
}))
vi.mock('../../../../core/auth/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'user-1', email: 'tecnico@labhub.test' } }),
}))
vi.mock('../../../../core/memberships/service', () => ({
  membershipService: { can: (...args: unknown[]) => mocks.can(...args) },
}))
vi.mock('../../services/labReservations', () => ({
  fetchLabReservations: (...args: unknown[]) => mocks.fetch(...args),
  createLabReservation: (...args: unknown[]) => mocks.create(...args),
  updateLabReservation: (...args: unknown[]) => mocks.update(...args),
  cancelLabReservation: (...args: unknown[]) => mocks.cancel(...args),
}))

import { AgendaView } from '../Agenda'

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

  it('sugere o próximo horário futuro ao abrir uma nova reserva', () => {
    expect(getDefaultAgendaSlot(new Date(2026, 11, 22, 12, 20))).toEqual({
      date: '2026-12-22', start: '13:00', end: '14:00',
    })
    expect(getDefaultAgendaSlot(new Date(2026, 11, 22, 19, 20))).toEqual({
      date: '2026-12-23', start: '08:00', end: '10:00',
    })
  })

  it('bloqueia dias e horários passados sem bloquear os próximos horários de hoje', () => {
    const now = new Date(2026, 11, 22, 12, 20)
    expect(isPastAgendaSlot(new Date(2026, 11, 21), 18, now)).toBe(true)
    expect(isPastAgendaSlot(new Date(2026, 11, 22), 12, now)).toBe(true)
    expect(isPastAgendaSlot(new Date(2026, 11, 22), 13, now)).toBe(false)
    expect(isPastAgendaSlot(new Date(2026, 11, 23), 7, now)).toBe(false)
  })
})

describe('AgendaView — interface e fluxo de reservas', () => {
  beforeEach(() => {
    mocks.fetch.mockResolvedValue([])
    mocks.create.mockResolvedValue({ id: 'reservation-1' })
    mocks.update.mockResolvedValue({ id: 'reservation-1' })
    mocks.cancel.mockResolvedValue(undefined)
    mocks.can.mockImplementation((_user, action) => Promise.resolve(action === 'reservelab.lab.reserve'))
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('renderiza os sete dias, a régua horária e os filtros dos dois laboratórios', async () => {
    render(<AgendaView />)

    expect(await screen.findByRole('heading', { name: 'Agenda de laboratórios' })).toBeInTheDocument()
    for (const day of ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']) {
      expect(screen.getByText(day)).toBeInTheDocument()
    }
    expect(screen.getByText('07:00')).toBeInTheDocument()
    expect(screen.getByText('19:00')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Lab 1/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /Lab 2/ })).toHaveAttribute('aria-pressed', 'true')
    expect(mocks.fetch).toHaveBeenCalledWith('ws-1', expect.any(String), expect.any(String))
  })

  it('não exibe criação para usuário sem Action de reserva ou gestão', async () => {
    mocks.can.mockResolvedValue(false)
    render(<AgendaView />)

    await screen.findByRole('heading', { name: 'Agenda de laboratórios' })
    await waitFor(() => expect(mocks.can).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('button', { name: /Adicionar reserva/ })).not.toBeInTheDocument()
  })

  it('cria reserva conjunta dos dois laboratórios com workspace explícito', async () => {
    render(<AgendaView />)
    fireEvent.click(await screen.findByRole('button', { name: /Adicionar reserva/ }))

    fireEvent.change(screen.getByLabelText(/Professor/), { target: { value: 'Prof. Ana' } })
    fireEvent.change(screen.getByLabelText(/Assunto da reserva/), { target: { value: 'Aula de redes' } })
    fireEvent.change(screen.getByLabelText(/Descrição/), { target: { value: 'Prática de infraestrutura' } })
    fireEvent.change(screen.getByLabelText('Data *'), {
      target: { value: dateInputValue(new Date(Date.now() + 86_400_000)) },
    })
    fireEvent.change(screen.getByLabelText('Horário inicial *'), { target: { value: '09:00' } })
    fireEvent.change(screen.getByLabelText('Horário final *'), { target: { value: '10:00' } })
    fireEvent.click(screen.getByRole('button', { name: 'Laboratório 2' }))
    fireEvent.click(screen.getByRole('button', { name: 'Criar reserva' }))

    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1))
    expect(mocks.create).toHaveBeenCalledWith('ws-1', expect.objectContaining({
      professor: 'Prof. Ana',
      assunto: 'Aula de redes',
      data: dateInputValue(new Date(Date.now() + 86_400_000)),
      horario_inicio: '09:00',
      horario_fim: '10:00',
      labs: ['LAB01', 'LAB02'],
    }))
  })

  it('traduz conflito retornado pelo banco em mensagem útil para o usuário', async () => {
    mocks.create.mockRejectedValue(new Error('lab_reservation_conflict'))
    render(<AgendaView />)
    fireEvent.click(await screen.findByRole('button', { name: /Adicionar reserva/ }))

    fireEvent.change(screen.getByLabelText(/Professor/), { target: { value: 'Prof. Ana' } })
    fireEvent.change(screen.getByLabelText(/Assunto da reserva/), { target: { value: 'Aula de redes' } })
    fireEvent.change(screen.getByLabelText(/Descrição/), { target: { value: 'Prática' } })
    fireEvent.change(screen.getByLabelText('Data *'), {
      target: { value: dateInputValue(new Date(Date.now() + 86_400_000)) },
    })
    fireEvent.change(screen.getByLabelText('Horário inicial *'), { target: { value: '09:00' } })
    fireEvent.change(screen.getByLabelText('Horário final *'), { target: { value: '10:00' } })
    fireEvent.click(screen.getByRole('button', { name: 'Criar reserva' }))

    expect(await screen.findByText(/Conflito de horário/)).toBeInTheDocument()
  })
})
