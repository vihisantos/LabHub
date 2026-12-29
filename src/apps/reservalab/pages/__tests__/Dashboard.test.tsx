import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { DashboardView } from '../Dashboard'

// Mock services
vi.mock('../../services/supabase', () => ({
  fetchTabletReservas: vi.fn(),
}))

vi.mock('../../services/labReservations', () => ({
  fetchLabReservations: vi.fn().mockResolvedValue([]),
}))

vi.mock('@/lib/supabase', () => ({ defaultDb: null }))

vi.mock('@/core/workspaces/WorkspaceContext', () => ({
  useWorkspace: () => ({ workspace: { id: 'ws-1', name: 'Campus A', slug: 'campus-a' } }),
}))

// Mock useIsMobile
vi.mock('../../hooks/useIsMobile', () => ({
  useIsMobile: vi.fn(() => false),
}))

// Mock framer-motion
vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...props }: any) => <div {...props}>{children}</div>,
    button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
    span: ({ children, ...props }: any) => <span {...props}>{children}</span>,
  },
  AnimatePresence: ({ children }: any) => <>{children}</>,
}))

// Mock recharts - SVGs are fine in jsdom
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: any) => <div style={{ width: '100%', height: 200 }}>{children}</div>,
  BarChart: ({ children }: any) => <div data-testid="bar-chart">{children}</div>,
  Bar: () => <div>Bar</div>,
  XAxis: () => <div>XAxis</div>,
  YAxis: () => <div>YAxis</div>,
  CartesianGrid: () => <div>Grid</div>,
  Tooltip: () => <div>Tooltip</div>,
  AreaChart: ({ children }: any) => <div data-testid="area-chart">{children}</div>,
  Area: () => <div>Area</div>,
}))

const mockNavigate = vi.fn()
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom')
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  }
})

import { fetchTabletReservas } from '../../services/supabase'
import { fetchLabReservations } from '../../services/labReservations'
import { useIsMobile } from '../../hooks/useIsMobile'

const mockTabletReservas = [
  { id: '11111111-1111-4111-8111-111111111111', sala: 'Sala 1', quantidade_tablets: 10, professor: 'Prof. Ana', horario_inicio: new Date(Date.now() + 1000).toISOString(), horario_fim: new Date(Date.now() + 7200000).toISOString(), finalidade: 'Aula prática', reservado_por: 'Maria', status: 'ativa' },
]

function renderDashboard() {
  return render(
    <MemoryRouter>
      <DashboardView />
    </MemoryRouter>,
  )
}

describe('DashboardView — dados Supabase', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useRealTimers()
    ;(fetchTabletReservas as any).mockResolvedValue(mockTabletReservas)
    ;(useIsMobile as any).mockReturnValue(false)
  })

  afterEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-25T12:00:00Z'))
  })

  it('consulta reservas de laboratório no Supabase sem usar a planilha', async () => {
    renderDashboard()
    await waitFor(() => expect(fetchLabReservations).toHaveBeenCalled())
    expect(fetchLabReservations).toHaveBeenCalledWith('ws-1', expect.any(String), expect.any(String))
    expect(screen.queryByTestId('lab-reservations-maintenance')).not.toBeInTheDocument()
  })

  it('continua consultando tablets no Supabase', async () => {
    renderDashboard()
    await waitFor(() => expect(fetchTabletReservas).toHaveBeenCalledTimes(1))
    expect(fetchTabletReservas).toHaveBeenCalledWith(expect.any(Date), expect.any(Date), 'ws-1')
  })



  it('renderiza a visão geral e os gráficos sem reservas de laboratório', async () => {
    renderDashboard()
    expect(await screen.findByText('Visão Geral')).toBeInTheDocument()
    expect(screen.getByText('Ocupação da Semana')).toBeInTheDocument()
  })
})
