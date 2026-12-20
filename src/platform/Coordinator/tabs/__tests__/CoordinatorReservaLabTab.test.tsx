import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react'
import { CoordinatorReservaLabTab } from '../CoordinatorReservaLabTab'
import type { CoordinatedUnit } from '../../../../core/permissions/coordinatorService'
import type { Workspace } from '../../../../core/workspaces/types'

const mockUseModuleLevel = vi.hoisted(() => vi.fn())
const mockFetchTabletReservas = vi.hoisted(() => vi.fn())

vi.mock('../../../../core/permissions/useModuleVisibility', () => ({
  useModuleLevel: (...args: unknown[]) => mockUseModuleLevel(...args),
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
    spreadsheet_url: '',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  }
}

function labsResponse(over: Record<string, unknown> = {}) {
  return { lab1_reservas: [], lab2_reservas: [], reservas_semana: [], ...over }
}

function labReserva(data: string, over: Record<string, unknown> = {}) {
  return {
    horario: '07h30 às 09h20',
    responsavel: 'Prof. Ana',
    observacao: 'Química',
    reserva_feita_por: 'Coordenação',
    alunos: 12,
    labs: ['LAB01'],
    lab: 'LAB01',
    data,
    ...over,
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

describe('CoordinatorReservaLabTab — pausa da fonte de laboratório', () => {
  beforeEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
    mockUseModuleLevel.mockReturnValue({ visible: true, loading: false })
    mockFetchTabletReservas.mockResolvedValue([
      tabletReserva('tablet-1', '2026-09-20T13:00:00-03:00'),
    ])
  })

  it('informa que reservas de laboratório estão pausadas e mantém tablets', async () => {
    renderTab([unit('ws1', 'Campus A')], [workspace('ws1', 'campus-a')])
    const unitBlock = await screen.findByTestId('reservalab-unit-ws1')
    expect(within(unitBlock).getByText(/temporariamente pausadas durante a migração/i)).toBeInTheDocument()
    expect(within(unitBlock).getByTestId('reservalab-tablet-card')).toBeInTheDocument()
  })

  it('não chama a API da planilha e consulta tablets pelo id do workspace', async () => {
    renderTab([unit('ws1', 'Campus A')], [workspace('ws1', 'campus-a')])
    await screen.findByTestId('reservalab-unit-ws1')
    expect(mockFetchReservas).not.toHaveBeenCalled()
    expect(mockFetchTabletReservas).toHaveBeenCalledWith(expect.any(Date), expect.any(Date), 'ws1')
  })

  it('mantém isolamento por unidade e não busca workspace fora do contexto', async () => {
    renderTab([unit('ws2', 'Campus B')], [workspace('ws1', 'campus-a')])
    await waitFor(() => expect(screen.queryByTestId('reservalab-loading')).toBeNull())
    expect(mockFetchTabletReservas).not.toHaveBeenCalled()
    expect(mockFetchReservas).not.toHaveBeenCalled()
  })

  it('papel sem acesso ao ReservaLab não busca dados', async () => {
    mockUseModuleLevel.mockReturnValue({ visible: false, loading: false })
    renderTab([unit('ws1', 'Campus A')], [workspace('ws1', 'campus-a')])
    expect(await screen.findByTestId('reservalab-restricted')).toBeInTheDocument()
    expect(mockFetchTabletReservas).not.toHaveBeenCalled()
    expect(mockFetchReservas).not.toHaveBeenCalled()
  })
})
