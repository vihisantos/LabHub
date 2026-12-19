import { describe, it, expect, vi, beforeEach } from 'vitest'
import { defaultDb } from '../../../lib/supabase'
import {
  AUDIT_CACHE_TTL_MS,
  AUDIT_FETCH_PAGE_SIZE,
  AUDIT_PAGE_SIZE,
  AUDIT_WINDOW_LIMIT,
  serverAuditService,
} from '../serverAuditService'
import type { ServerAuditLog } from '../serverAuditService'

const mockDefaultDb = defaultDb as unknown as {
  from: ReturnType<typeof vi.fn>
}

vi.mock('../../../lib/supabase', () => ({
  defaultDb: { from: vi.fn() },
}))

function mockSelectResult(result: any) {
  const chain: any = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    order: vi.fn(() => chain),
    range: vi.fn(() => chain),
    gte: vi.fn(() => chain),
    or: vi.fn(() => chain),
    limit: vi.fn(async () => result),
  }
  mockDefaultDb.from.mockReturnValue(chain)
  return chain
}

const row: ServerAuditLog = {
  id: 'aud-1',
  workspace_id: 'ws-1',
  actor_id: 'u-1',
  actor_name: 'Maria',
  action: 'claim',
  entity: 'ticket',
  entity_id: 't-1',
  entity_label: '#12 · Lab 3',
  meta: {},
  timestamp: '2026-09-10T10:00:00.000Z',
}

describe('serverAuditService (tabela app_audit_logs, migration 054)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('mantém o tamanho de página Admin e define busca sob demanda de 50', () => {
    expect(AUDIT_WINDOW_LIMIT).toBe(500)
    expect(AUDIT_PAGE_SIZE).toBe(200)
    expect(AUDIT_FETCH_PAGE_SIZE).toBe(50)
  })

  it('getMy limita a 50 e ordena por timestamp desc sem filtro de workspace no cliente', async () => {
    const chain = mockSelectResult({ data: [row], error: null })
    const logs = await serverAuditService.getMy()
    expect(logs).toHaveLength(1)
    expect(logs[0].action).toBe('claim')
    expect(mockDefaultDb.from).toHaveBeenCalledWith('app_audit_logs')
    expect(chain.order).toHaveBeenCalledWith('timestamp', { ascending: false })
    expect(chain.eq).not.toHaveBeenCalled()
  })

  it('getByActor filtra por actor_id (RLS decide o que é exposto)', async () => {
    const chain = mockSelectResult({ data: [row], error: null })
    const logs = await serverAuditService.getByActor('u-1')
    expect(logs).toHaveLength(1)
    expect(chain.eq).toHaveBeenCalledWith('actor_id', 'u-1')
  })

  it('getByWorkspace passa a ler até 500 registros e mantém o escopo no banco', async () => {
    const chain = mockSelectResult({ data: [row], error: null })
    const logs = await serverAuditService.getByWorkspace('ws-1')
    expect(logs[0].workspace_id).toBe('ws-1')
    expect(chain.eq).toHaveBeenCalledWith('workspace_id', 'ws-1')
    expect(chain.limit).toHaveBeenCalledWith(500)
  })

  it('cacheia leituras do workspace por 2 minutos e refresh explícito ignora o cache', async () => {
    expect(AUDIT_CACHE_TTL_MS).toBe(120_000)
    const firstChain = mockSelectResult({ data: [row], error: null })
    const first = await serverAuditService.getByWorkspace('ws-cache-test', 50)
    expect(first).toHaveLength(1)
    expect(firstChain.limit).toHaveBeenCalledWith(50)

    vi.clearAllMocks()
    mockSelectResult({ data: [{ ...row, id: 'aud-fresh' }], error: null })
    const cached = await serverAuditService.getByWorkspace('ws-cache-test', 50)
    expect(cached[0].id).toBe('aud-1')
    expect(mockDefaultDb.from).not.toHaveBeenCalled()

    const refreshedChain = mockSelectResult({ data: [{ ...row, id: 'aud-fresh' }], error: null })
    const refreshed = await serverAuditService.getByWorkspace('ws-cache-test', 50, 0, true)
    expect(refreshed[0].id).toBe('aud-fresh')
    expect(refreshedChain.limit).toHaveBeenCalledWith(50)
  })

  it('paginação por cursor filtra workspace, período, ação e ator no banco', async () => {
    const chain = mockSelectResult({ data: [row], error: null })
    const page = await serverAuditService.getByWorkspacePage(
      'ws-1',
      { timestamp: row.timestamp, id: row.id },
      { periodDays: 30, action: 'claim', actorId: 'u-1' },
    )
    expect(page.rows).toHaveLength(1)
    expect(page.hasMore).toBe(false)
    expect(chain.eq).toHaveBeenCalledWith('workspace_id', 'ws-1')
    expect(chain.eq).toHaveBeenCalledWith('action', 'claim')
    expect(chain.eq).toHaveBeenCalledWith('actor_id', 'u-1')
    expect(chain.gte).toHaveBeenCalledWith('timestamp', expect.any(String))
    expect(chain.or).toHaveBeenCalledWith(
      `timestamp.lt.${row.timestamp},and(timestamp.eq.${row.timestamp},id.lt.${row.id})`,
    )
    expect(chain.order).toHaveBeenNthCalledWith(1, 'timestamp', { ascending: false })
    expect(chain.order).toHaveBeenNthCalledWith(2, 'id', { ascending: false })
    expect(chain.limit).toHaveBeenCalledWith(AUDIT_FETCH_PAGE_SIZE + 1)
  })

  it('paginação nunca ultrapassa a janela de 500 (sem carregamento ilimitado)', async () => {
    const chain = mockSelectResult({ data: [row], error: null })
    await serverAuditService.getByWorkspace('ws-1', 9999, 490)
    expect(chain.range).toHaveBeenCalledWith(490, 499)
    expect(chain.limit).toHaveBeenCalledWith(10)

    vi.clearAllMocks()
    const logs = await serverAuditService.getByWorkspace('ws-1', 9999, 500)
    expect(logs).toEqual([])
    expect(mockDefaultDb.from).not.toHaveBeenCalled()
  })

  it('erro de schema/RLS (tabela inexistente) → [] fail-closed, não lança', async () => {
    mockSelectResult({ data: null, error: { code: 'PGRST301' } })
    const logs = await serverAuditService.getMy(50, 0, true)
    expect(logs).toEqual([])
  })

  it('erro real é propagado (sem degradar para [] silencioso)', async () => {
    mockSelectResult({ data: null, error: { code: '23505', message: 'conflict' } })
    await expect(serverAuditService.getMy(50, 0, true)).rejects.toThrow()
  })

  it('normaliza ausências (actor null/empty) sem quebrar', async () => {
    mockSelectResult({
      data: [{ ...row, actor_id: null, actor_name: '', meta: null }],
      error: null,
    })
    const logs = await serverAuditService.getByActor('u-1', 50, 0, true)
    expect(logs[0].actor_name).toBe('')
    expect(logs[0].meta).toEqual({})
  })
})
