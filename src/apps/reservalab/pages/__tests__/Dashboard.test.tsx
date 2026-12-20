import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { DashboardView } from '../Dashboard'

// Mock services
vi.mock('../../services/api', () => ({
  fetchReservas: vi.fn(),
}))

vi.mock('../../services/supabase', () => ({
  fetchTabletReservas: vi.fn(),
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

import { fetchReservas } from '../../services/api'
import { fetchTabletReservas } from '../../services/supabase'
import { useIsMobile } from '../../hooks/useIsMobile'

const mockReservasData = {
  lab1_reservas: [
    { horario: '07h30 às 09h20', responsavel: 'Prof. Silva', observacao: 'Matemática', reserva_feita_por: 'João', alunos: '30', labs: ['LAB01'], lab: 'LAB01', data: '29/06/2026' },
    { horario: '09h30 às 11h20', responsavel: 'Prof. Ana', observacao: 'Física', reserva_feita_por: 'Maria', alunos: '25', labs: ['LAB01'], lab: 'LAB01', data: '29/06/2026' },
  ],
  lab2_reservas: [
    { horario: '13h30 às 15h20', responsavel: 'Prof. Carlos', observacao: 'Química', reserva_feita_por: 'Pedro', alunos: '20', labs: ['LAB02'], lab: 'LAB02', data: '29/06/2026' },
  ],
  reservas_semana: [
    { horario: '07h30 às 09h20', responsavel: 'Prof. Silva', observacao: 'Matemática', reserva_feita_por: 'João', alunos: '30', labs: ['LAB01'], lab: 'LAB01', data: '29/06/2026' },
    { horario: '13h30 às 15h20', responsavel: 'Prof. Carlos', observacao: 'Química', reserva_feita_por: 'Pedro', alunos: '20', labs: ['LAB02'], lab: 'LAB02', data: '30/06/2026' },
  ],
}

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

describe('DashboardView — pausa da fonte de laboratório', () => {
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

  it('mostra o aviso de manutenção das reservas de laboratório', async () => {
    renderDashboard()
    expect(await screen.findByTestId('lab-reservations-maintenance')).toBeInTheDocument()
  })

  it('continua consultando tablets no Supabase', async () => {
    renderDashboard()
    await waitFor(() => expect(fetchTabletReservas).toHaveBeenCalledTimes(1))
  })

  it('não consulta a API legada de reservas da planilha', async () => {
    renderDashboard()
    await screen.findByTestId('lab-reservations-maintenance')
    expect(fetchReservas).not.toHaveBeenCalled()
  })

  it('renderiza a visão geral e os gráficos sem reservas de laboratório', async () => {
    renderDashboard()
    expect(await screen.findByText('Visão Geral')).toBeInTheDocument()
    expect(screen.getByText('Ocupação da Semana')).toBeInTheDocument()
  })
})
