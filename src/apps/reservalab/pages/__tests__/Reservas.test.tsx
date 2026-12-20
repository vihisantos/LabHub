import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ReservasView } from '../Reservas'

// Mock services
vi.mock('../../services/api', () => ({
  fetchReservas: vi.fn(),
}))

vi.mock('../../services/supabase', () => ({
  fetchTabletReservas: vi.fn(),
}))

// Mock framer-motion
vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...props }: any) => <div {...props}>{children}</div>,
    button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
    h2: ({ children, ...props }: any) => <h2 {...props}>{children}</h2>,
  },
  AnimatePresence: ({ children }: any) => <>{children}</>,
}))

// Mock child components
vi.mock('../../components/ReservationCard', () => ({
  ReservationCard: ({ reservation, onClick }: any) => (
    <div data-testid="reservation-card" onClick={() => onClick(reservation)}>
      {reservation.subject} - {reservation.time}
    </div>
  ),
}))

vi.mock('../../components/ReservationModal', () => ({
  ReservationModal: ({ reservation, onClose }: any) => (
    <div data-testid="reservation-modal">
      <span>{reservation.subject}</span>
      <button onClick={onClose}>Fechar</button>
    </div>
  ),
}))

vi.mock('../../components/TabletReservationCard', () => ({
  TabletReservationCard: ({ reservation, onClick }: any) => (
    <div data-testid="tablet-card" onClick={() => onClick(reservation)}>
      {reservation.sala}
    </div>
  ),
}))

vi.mock('../../components/TabletModal', () => ({
  TabletModal: ({ reservation, onClose }: any) => (
    <div data-testid="tablet-modal">
      <span>{reservation.sala}</span>
      <button onClick={onClose}>Fechar</button>
    </div>
  ),
}))

vi.mock('../../components/WeeklyCalendar', () => ({
  WeeklyCalendar: ({ weekData }: any) => (
    <div data-testid="weekly-calendar">
      {weekData.length} dias
    </div>
  ),
}))

import { fetchReservas } from '../../services/api'
import { fetchTabletReservas } from '../../services/supabase'

const mockReservasData = {
  lab1_reservas: [
    { horario: '07h30', responsavel: 'Prof. Silva', observacao: 'Matemática', reserva_feita_por: 'João', alunos: '30', labs: ['LAB01'], lab: 'LAB01', data: '29/06/2026' },
    { horario: '09h30', responsavel: 'Prof. Ana', observacao: 'Física', reserva_feita_por: '', alunos: '25', labs: ['LAB01'], lab: 'LAB01', data: '29/06/2026' },
  ],
  lab2_reservas: [
    { horario: '13h30', responsavel: 'Prof. Carlos', observacao: 'Química', reserva_feita_por: 'Pedro', alunos: '20', labs: ['LAB02'], lab: 'LAB02', data: '29/06/2026' },
  ],
  reservas_semana: [],
}

const mockTabletReservas = [
  { id: '11111111-1111-4111-8111-111111111111', sala: 'Sala 1', quantidade_tablets: 10, professor: 'Prof. Ana', horario_inicio: new Date(Date.now() + 1000).toISOString(), horario_fim: new Date(Date.now() + 7200000).toISOString(), finalidade: 'Aula prática', reservado_por: 'Maria', status: 'ativa' },
]

function renderReservas() {
  return render(
    <MemoryRouter>
      <ReservasView />
    </MemoryRouter>,
  )
}

describe('ReservasView — pausa da fonte de laboratório', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useRealTimers()
    ;(fetchTabletReservas as any).mockResolvedValue(mockTabletReservas)
  })

  afterEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-25T12:00:00Z'))
  })

  it('informa que as reservas de laboratório estão temporariamente pausadas', async () => {
    renderReservas()
    expect(await screen.findByTestId('lab-reservations-maintenance')).toBeInTheDocument()
    expect(screen.getByText(/preparando a migração das reservas para o Supabase/i)).toBeInTheDocument()
  })

  it('mantém a consulta e a exibição de reservas de tablets', async () => {
    renderReservas()
    expect(await screen.findByTestId('tablet-card')).toBeInTheDocument()
    expect(fetchTabletReservas).toHaveBeenCalledTimes(1)
  })

  it('não consulta mais a API legada da planilha', async () => {
    renderReservas()
    await screen.findByTestId('lab-reservations-maintenance')
    expect(fetchReservas).not.toHaveBeenCalled()
  })

  it('mantém o calendário semanal disponível para dados de tablets', async () => {
    renderReservas()
    expect(await screen.findByTestId('weekly-calendar')).toBeInTheDocument()
  })
})
