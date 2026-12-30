import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { fetchHealth } from '../api'

beforeEach(() => {
  vi.restoreAllMocks()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('fetchHealth', () => {
  it('retorna status de health quando fetch é bem-sucedido', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => ({ status: 'ok' }),
    } as Response)

    const result = await fetchHealth()
    expect(result).toEqual({ status: 'ok' })
    expect(fetch).toHaveBeenCalledWith('/api/health', expect.any(Object))
  })

  it('lança erro quando fetch retorna status não-ok', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: false,
      status: 503,
    } as Response)

    await expect(fetchHealth()).rejects.toThrow('API error: 503')
  })
})
