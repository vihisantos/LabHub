import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ComponentType } from 'react'

const mocks = vi.hoisted(() => ({
  can: vi.fn(),
  fetch: vi.fn(),
  user: { id: 'user-tech', is_super_admin: false, membershipsLoaded: true },
  workspace: { id: 'workspace-1', name: 'Piracicaba', slug: 'piracicaba' },
}))

vi.mock('../../../../core/auth/AuthContext', () => ({
  useAuth: () => ({ user: mocks.user }),
}))

vi.mock('../../../../core/workspaces/WorkspaceContext', () => ({
  useWorkspace: () => ({ workspace: mocks.workspace }),
}))

vi.mock('../../../../core/memberships/service', () => ({
  membershipService: { can: (...args: unknown[]) => mocks.can(...args) },
}))

vi.mock('../../services/labReservations', () => ({
  fetchLabReservations: (...args: unknown[]) => mocks.fetch(...args),
  createLabReservation: vi.fn(),
  updateLabReservation: vi.fn(),
  cancelLabReservation: vi.fn(),
}))

let AgendaView: ComponentType

beforeAll(async () => {
  ;({ AgendaView } = await import('../Agenda'))
})

function mondayOfCurrentWeek() {
  const date = new Date()
  date.setHours(12, 0, 0, 0)
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7))
  return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0')
}

function reservation(createdBy: string) {
  return {
    id: 'reservation-1',
    workspace_id: 'workspace-1',
    created_by: createdBy,
    professor: 'Prof. Ana',
    assunto: 'Aula de redes',
    finalidade: 'Prática',
    observacoes: '',
    alunos: 20,
    data: mondayOfCurrentWeek(),
    horario_inicio: '09:00:00',
    horario_fim: '11:00:00',
    labs: ['LAB01'],
    status: 'ativa',
    created_at: '',
    updated_at: '',
  }
}

describe('Agenda semanal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.can.mockImplementation((_user: unknown, action: string) =>
      Promise.resolve(action === 'reservelab.lab.reserve'),
    )
    mocks.fetch.mockResolvedValue([])
  })

  it('mostra os dias e a régua de horários com dados do workspace', async () => {
    render(<AgendaView />)

    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledWith(
      'workspace-1',
      expect.any(String),
      expect.any(String),
    ))
    expect(await screen.findByText('Agenda de laboratórios')).toBeInTheDocument()
    expect(screen.getByText('07:00')).toBeInTheDocument()
    expect(screen.getByText('Seg')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Adicionar reserva/ })).toBeInTheDocument()
  })

  it('permite ao técnico editar uma reserva criada por ele', async () => {
    mocks.fetch.mockResolvedValue([reservation('user-tech')])
    render(<AgendaView />)

    const event = await screen.findByTitle('Aula de redes · Prof. Ana')
    expect(event).toBeEnabled()
    fireEvent.click(event)
    expect(await screen.findByRole('button', { name: /Salvar alterações/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Cancelar reserva/ })).toBeInTheDocument()
  })

  it('bloqueia edição de reserva criada por outro usuário', async () => {
    mocks.fetch.mockResolvedValue([reservation('another-user')])
    render(<AgendaView />)

    const event = await screen.findByTitle('Aula de redes · Prof. Ana')
    expect(event).toBeDisabled()
  })
})
