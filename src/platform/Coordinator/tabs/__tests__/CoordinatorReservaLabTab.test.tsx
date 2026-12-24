import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import { CoordinatorReservaLabTab } from '../CoordinatorReservaLabTab'
import type { CoordinatedUnit } from '../../../../core/permissions/coordinatorService'
import type { Workspace } from '../../../../core/workspaces/types'

const mockUseModuleLevel = vi.hoisted(() => vi.fn())
const mockFetchTabletReservas = vi.hoisted(() => vi.fn())
const mockFetchLabReservations = vi.hoisted(() => vi.fn())

vi.mock('../../../../core/permissions/useModuleVisibility', () => ({
  useModuleLevel: (...args: unknown[]) => mockUseModuleLevel(...args),
}))

vi.mock('../../../../apps/reservalab/services/labReservations', () => ({
  fetchLabReservations: (...args: unknown[]) => mockFetchLabReservations(...args),
}))

vi.mock('../../../../apps/reservalab/services/supabase', () => ({
  fetchTabletReservas: (...args: unknown[]) => mockFetchTabletReservas(...args),
}))

function unit(unitId: string, unitName: string): CoordinatedUnit {
  return {
    coordination: {
      id: `coordination-${unitId}`,
      profile_id: 'u-coord',
      workspace_id: unitId,
      role_id: 'role-x',
      status: 'active' as const,
      managed_by: null,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    unitId,
    unitName,
    leaders: [],
  }
}

function workspace(id: string, slug: string): Workspace {
  return {
    id,
    name: `Campus ${id}`,
    slug,
    location: '',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  }
}

function tabletReserva(id: string, horarioInicio: string, over: Record<string, unknown> = {}) {
  return {
    id,
    sala: 'Sala 10',
    quantidade_tablets: 10,
    professor: 'Prof. Bruno',
    horario_inicio: horarioInicio,
    horario_fim: horarioInicio.replace(/T(\d+)/, (_, h: string) => `T${Number(h) + 2}`),
    finalidade: 'Aula',
    reservado_por: 'Coordenação',
    status: 'ativa',
    workspace_id: 'ws1',
    ...over,
  }
}

function renderTab(units: CoordinatedUnit[], workspaces: Workspace[]) {
  return render(<CoordinatorReservaLabTab units={units} workspaces={workspaces} />)
}

describe('CoordinatorReservaLabTab — leitura Supabase por unidade', () => {
  beforeEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
    mockUseModuleLevel.mockReturnValue({ visible: true, loading: false })
    const now = new Date()
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
    mockFetchTabletReservas.mockResolvedValue([
      tabletReserva('tablet-1', today + 'T13:00:00-03:00'),
    ])
    mockFetchLabReservations.mockResolvedValue([{
      id: 'lab-1', workspace_id: 'ws1', created_by: 'u1', professor: 'Prof. Ana',
      assunto: 'Aula de redes', finalidade: 'Prática de infraestrutura', observacoes: '',
      alunos: 25, data: today, horario_inicio: '09:00:00', horario_fim: '11:00:00',
      labs: ['LAB01', 'LAB02'], status: 'ativa', created_at: '', updated_at: '',
    }])
  })

  it('exibe reservas de laboratório e mantém tablets em modo somente leitura', async () => {
    renderTab([unit('ws1', 'Campus A')], [workspace('ws1', 'campus-a')])
    const unitBlock = await screen.findByTestId('reservalab-unit-ws1')
    expect(within(unitBlock).getByTestId('reservalab-lab-card')).toBeInTheDocument()
    expect(within(unitBlock).getByText('Aula de redes')).toBeInTheDocument()
    expect(within(unitBlock).getByTestId('reservalab-tablet-card')).toBeInTheDocument()
  })

  it('resume ocupação diária por unidade considerando duração, laboratórios e pendências', async () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    mockFetchLabReservations.mockResolvedValueOnce([
      { id: 'lab-active', workspace_id: 'ws1', created_by: 'u1', professor: 'Prof. Ana',
        assunto: 'Aula de redes', finalidade: 'Prática', observacoes: '', alunos: 25,
        data: today, horario_inicio: '09:00:00', horario_fim: '11:00:00',
        labs: ['LAB01', 'LAB02'], status: 'ativa', created_at: '', updated_at: '' },
      { id: 'lab-pending', workspace_id: 'ws1', created_by: 'u2', professor: 'Prof. Bia',
        assunto: 'Aula pendente', finalidade: 'Prática', observacoes: '', alunos: 20,
        data: today, horario_inicio: '13:00:00', horario_fim: '14:00:00',
        labs: ['LAB01'], status: 'pendente', created_at: '', updated_at: '' },
    ])
    renderTab([unit('ws1', 'Campus A')], [{ ...workspace('ws1', 'campus-a'), lab_count: 2 }])
    const summary = await screen.findByTestId('reservalab-unit-occupancy')
    expect(within(summary).getByText('Confirmadas')).toBeInTheDocument()
    expect(within(summary).getByText('Pendentes')).toBeInTheDocument()
    expect(within(summary).getByText('5.0h / 26h')).toBeInTheDocument()
    expect(within(summary).getByText('19%')).toBeInTheDocument()
  })

  it('exibe solicitações pendentes em leitura sem oferecer ações de gestão', async () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    mockFetchLabReservations.mockResolvedValueOnce([
      { id: 'lab-pending', workspace_id: 'ws1', created_by: 'u-tech', professor: 'Prof. Bia',
        assunto: 'Aula pendente', finalidade: 'Prática', observacoes: '', alunos: 20,
        data: today, horario_inicio: '14:00:00', horario_fim: '16:00:00',
        labs: ['LAB01'], status: 'pendente', created_at: '', updated_at: '' },
    ])
    renderTab([unit('ws1', 'Campus A')], [workspace('ws1', 'campus-a')])
    const unitBlock = await screen.findByTestId('reservalab-unit-ws1')
    expect(within(unitBlock).getByText('Aula pendente')).toBeInTheDocument()
    expect(within(unitBlock).getByText('Pendente')).toBeInTheDocument()
    expect(within(unitBlock).queryByRole('button', { name: /aprovar|rejeitar|editar|cancelar/i })).toBeNull()
  })

  it('consulta reservas de laboratório e tablets pelo workspace', async () => {
    renderTab([unit('ws1', 'Campus A')], [workspace('ws1', 'campus-a')])
    await screen.findByTestId('reservalab-unit-ws1')
    expect(mockFetchLabReservations).toHaveBeenCalledWith('ws1', expect.any(String), expect.any(String))
    expect(mockFetchTabletReservas).toHaveBeenCalledWith(expect.any(Date), expect.any(Date), 'ws1')
  })

  it('mantém isolamento por unidade e não busca workspace fora do contexto', async () => {
    renderTab([unit('ws2', 'Campus B')], [workspace('ws1', 'campus-a')])
    await waitFor(() => expect(screen.queryByTestId('reservalab-loading')).toBeNull())
    expect(mockFetchTabletReservas).not.toHaveBeenCalled()
    expect(mockFetchLabReservations).not.toHaveBeenCalled()
  })

  it('papel sem acesso ao ReservaLab não busca dados', async () => {
    mockUseModuleLevel.mockReturnValue({ visible: false, loading: false })
    renderTab([unit('ws1', 'Campus A')], [workspace('ws1', 'campus-a')])
    expect(await screen.findByTestId('reservalab-restricted')).toBeInTheDocument()
    expect(mockFetchTabletReservas).not.toHaveBeenCalled()
    expect(mockFetchLabReservations).not.toHaveBeenCalled()
  })
})
