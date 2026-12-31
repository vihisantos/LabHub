import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'

vi.mock('../../services/labReservations', () => ({ fetchLabReservations: vi.fn() }))
vi.mock('../../services/supabase', () => ({ fetchTabletReservas: vi.fn() }))
vi.mock('../../../../lib/supabase', () => ({ defaultDb: null }))

import { useUpcomingReservations } from '../useUpcomingReservations'
import { fetchLabReservations } from '../../services/labReservations'
import { fetchTabletReservas } from '../../services/supabase'

describe('useUpcomingReservations', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useRealTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('começa vazio', () => {
    const { result } = renderHook(() => useUpcomingReservations())
    expect(result.current.labReservas).toEqual([])
    expect(result.current.tabletReservas).toEqual([])
  })

  it('carrega apenas lab e tablet de hoje para o workspace', async () => {
    // Fixa o relógio no meio do dia: o teste não deve falhar quando o CI roda perto da meia-noite.
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 5, 15, 10, 0, 0))
    const today = new Date()
    const dateKey = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0')
    const start = new Date(Date.now() + 30 * 60 * 1000)
    const end = new Date(start.getTime() + 2 * 60 * 60 * 1000)
    const time = (date: Date) => String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0') + ':00'
    ;(fetchLabReservations as any).mockResolvedValue([{
      id: 'lab-1', workspace_id: 'ws-1', created_by: 'u1', professor: 'Prof. A',
      assunto: 'Aula', finalidade: 'Prática', observacoes: '', alunos: 20,
      data: dateKey, horario_inicio: time(start), horario_fim: time(end),
      labs: ['LAB01'], status: 'ativa', created_at: '', updated_at: '',
    }])
    ;(fetchTabletReservas as any).mockResolvedValue([
      { id: 't1', sala: 'Sala 1', quantidade_tablets: 10, professor: 'Prof. B',
        horario_inicio: start.toISOString(),
        horario_fim: end.toISOString(),
        finalidade: 'Aula', reservado_por: 'Maria', status: 'ativa' },
    ])

    const { result } = renderHook(() =>
      useUpcomingReservations('ws-1'),
    )
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(result.current.labReservas).toHaveLength(1)
    expect(result.current.labReservas[0]).toEqual({
      id: 'lab-1',
      label: 'Lab 1', horario: time(start).slice(0, 5) + ' - ' + time(end).slice(0, 5), responsavel: 'Prof. A',
    })
    expect(fetchLabReservations).toHaveBeenCalledWith('ws-1', expect.any(String), expect.any(String))
    expect(result.current.tabletReservas).toHaveLength(1)
  })

  it('filtra tablets fora do dia atual', async () => {
    ;(fetchLabReservations as any).mockResolvedValue([])
    const amanha = new Date()
    amanha.setDate(amanha.getDate() + 1)
    amanha.setHours(7, 10, 0, 0)
    ;(fetchTabletReservas as any).mockResolvedValue([
      { id: 't1', sala: 'Sala 1', quantidade_tablets: 10, professor: 'Prof. X',
        horario_inicio: amanha.toISOString(),
        horario_fim: new Date(amanha.getTime() + 2 * 3600000).toISOString(),
        finalidade: 'Aula', reservado_por: 'Maria', status: 'ativa' },
    ])

    const { result } = renderHook(() => useUpcomingReservations('ws-1'))
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })

    expect(result.current.tabletReservas).toHaveLength(0)
  })
})
