import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useUpcomingReservations } from '../useUpcomingReservations'

const mocks = vi.hoisted(() => ({
  fetchLabReservations: vi.fn(),
  fetchTabletReservas: vi.fn(),
}))

vi.mock('../../services/labReservations', () => ({
  fetchLabReservations: mocks.fetchLabReservations,
}))
vi.mock('../../services/supabase', () => ({
  fetchTabletReservas: mocks.fetchTabletReservas,
}))
vi.mock('../../../../lib/supabase', () => ({ defaultDb: null }))

async function flushPromises() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  mocks.fetchLabReservations.mockResolvedValue([])
  mocks.fetchTabletReservas.mockResolvedValue([])
})

afterEach(() => {
  delete (document as unknown as { visibilityState?: string }).visibilityState
  vi.useRealTimers()
})

describe('useUpcomingReservations — polling econômico', () => {
  it('carrega os dois fluxos e atualiza ao voltar para a aba', async () => {
    const { unmount } = renderHook(() => useUpcomingReservations('ws-1'))
    await flushPromises()
    expect(mocks.fetchLabReservations).toHaveBeenCalledTimes(1)
    expect(mocks.fetchTabletReservas).toHaveBeenCalledTimes(1)

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    await act(async () => { await vi.advanceTimersByTimeAsync(180_000) })
    expect(mocks.fetchLabReservations).toHaveBeenCalledTimes(1)
    expect(mocks.fetchTabletReservas).toHaveBeenCalledTimes(1)

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await flushPromises()
    expect(mocks.fetchLabReservations).toHaveBeenCalledTimes(2)
    expect(mocks.fetchTabletReservas).toHaveBeenCalledTimes(2)
    unmount()
  })

  it('não inicia uma segunda consulta enquanto a primeira está em andamento', async () => {
    let resolveLabs!: (rows: unknown[]) => void
    mocks.fetchLabReservations.mockImplementationOnce(
      () => new Promise((resolve) => { resolveLabs = resolve }),
    )
    const { unmount } = renderHook(() => useUpcomingReservations('ws-1'))
    await flushPromises()
    expect(mocks.fetchLabReservations).toHaveBeenCalledTimes(1)

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(mocks.fetchLabReservations).toHaveBeenCalledTimes(1)

    await act(async () => { resolveLabs([]); await Promise.resolve() })
    await flushPromises()
    unmount()
  })
})
