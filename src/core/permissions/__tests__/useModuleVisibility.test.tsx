import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockUseAuth = vi.hoisted(() => vi.fn())
const mockUseWorkspace = vi.hoisted(() => vi.fn())
const mockResolveActiveSlug = vi.hoisted(() => vi.fn())

vi.mock('../../auth/AuthContext', () => ({ useAuth: () => mockUseAuth() }))
vi.mock('../../workspaces/WorkspaceContext', () => ({ useWorkspace: () => mockUseWorkspace() }))
vi.mock('../../workspaces/apps', () => ({ isAppDisabled: () => false }))
vi.mock('../moduleVisibility', () => ({
  resolveActiveSlug: (...args: unknown[]) => mockResolveActiveSlug(...args),
  moduleLevelForSlug: (_slug: string | null, appId: string) => appId === 'reservalab' ? 'full' : 'none',
  moduleLevelForMembership: ({ user, slug, appId }: { user: { is_super_admin?: boolean }; slug: string | null; appId: string }) =>
    user?.is_super_admin || (slug === 'tec' && appId === 'reservalab') ? 'full' : 'none',
}))

import { useModuleLevel } from '../useModuleVisibility'

describe('useModuleLevel membership loading recovery', () => {
  afterEach(() => vi.useRealTimers())

  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    mockUseWorkspace.mockReturnValue({ workspace: { id: 'ws-1' } })
    mockResolveActiveSlug.mockResolvedValue('tec')
  })

  it('mantém fail-closed durante o carregamento e oferece estado recuperável após timeout', async () => {
    mockUseAuth.mockReturnValue({
      user: { id: 'u-1', is_super_admin: false, membershipsLoaded: false },
      loading: false,
    })

    const { result, rerender } = renderHook(() => useModuleLevel('reservalab'))

    expect(result.current.loading).toBe(true)
    expect(result.current.visible).toBe(false)
    expect(result.current.error).toBe(false)
    expect(mockResolveActiveSlug).not.toHaveBeenCalled()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000)
    })

    expect(result.current.loading).toBe(false)
    expect(result.current.visible).toBe(false)
    expect(result.current.error).toBe(true)

    vi.useRealTimers()
    mockUseAuth.mockReturnValue({
      user: { id: 'u-1', is_super_admin: false, membershipsLoaded: true },
      loading: false,
    })
    rerender()

    await waitFor(() => {
      expect(result.current.error).toBe(false)
      expect(result.current.loading).toBe(false)
    })
    expect(result.current.level).toBe('full')
    expect(mockResolveActiveSlug).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'u-1', membershipsLoaded: true }),
      'ws-1',
    )
  })

  it('converte falha na consulta do workspace em erro recuperável', async () => {
    mockUseAuth.mockReturnValue({
      user: { id: 'u-2', is_super_admin: false, membershipsLoaded: true },
      loading: false,
    })
    mockResolveActiveSlug.mockRejectedValueOnce(new Error('network unavailable'))

    const { result } = renderHook(() => useModuleLevel('reservalab'))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(result.current.loading).toBe(false)
    expect(result.current.visible).toBe(false)
    expect(result.current.error).toBe(true)
  })

})
