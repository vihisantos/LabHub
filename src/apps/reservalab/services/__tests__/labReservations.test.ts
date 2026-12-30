import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockFrom = vi.hoisted(() => vi.fn())
const mockRpc = vi.hoisted(() => vi.fn())

vi.mock('../../../../lib/supabase', () => ({
  defaultDb: { from: (...args: unknown[]) => mockFrom(...args), rpc: (...args: unknown[]) => mockRpc(...args) },
}))

import {
  cancelLabReservation,
  createLabReservationSeries,
  decideLabReservation,
  createLabReservation,
  createLabMaintenanceRequest,
  fetchLabReservations,
  fetchLabReservationAudit,
  fetchLabReservationBlockAudit,
  fetchLabWaitlistEntries,
  updateLabReservation,
  type LabReservationInput,
} from '../labReservations'

const input: LabReservationInput = {
  professor: 'Prof. Ana',
  assunto: 'Aula de redes',
  finalidade: 'Prática de infraestrutura',
  observacoes: '',
  alunos: 24,
  data: '2026-12-23',
  horario_inicio: '09:00',
  horario_fim: '11:00',
  labs: ['LAB01', 'LAB02'],
}

function builder(result: { data?: unknown; error?: unknown } = { data: [], error: null }) {
  const calls: Array<[string, ...unknown[]]> = []
  const query: Record<string, any> = {}
  for (const method of ['select', 'eq', 'gte', 'lte', 'order', 'range', 'or', 'limit', 'insert', 'update', 'in']) {
    query[method] = vi.fn((...args: unknown[]) => {
      calls.push([method, ...args])
      return query
    })
  }
  query.single = vi.fn(() => Promise.resolve(result))
  query.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject)
  return { query, calls }
}

describe('labReservations service', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockFrom.mockReset()
    mockRpc.mockReset()
  })

  it('consulta somente a semana e o workspace selecionados, ordenando dia e hora', async () => {
    const q = builder({ data: [{ id: 'r1' }], error: null })
    mockFrom.mockReturnValue(q.query)

    await expect(fetchLabReservations('ws-1', '2026-12-21', '2026-12-27')).resolves.toEqual([{ id: 'r1' }])

    expect(mockFrom).toHaveBeenCalledWith('lab_reservations')
    expect(q.calls).toEqual([
      ['select', 'id,workspace_id,created_by,professor,assunto,finalidade,observacoes,alunos,data,horario_inicio,horario_fim,labs,status,created_at,updated_at,rejection_reason,decided_by,decided_at,recurrence_group_id,recurrence_rule,recurrence_until'],
      ['eq', 'workspace_id', 'ws-1'],
      ['gte', 'data', '2026-12-21'],
      ['lte', 'data', '2026-12-27'],
      ['order', 'data', { ascending: true }],
      ['order', 'horario_inicio', { ascending: true }],
      ['order', 'id', { ascending: true }],
      ['range', 0, 999],
    ])
  })

  it('pagina reservas em lotes de 1.000 sem truncar semanas movimentadas', async () => {
    const firstPage = builder({ data: Array.from({ length: 1000 }, (_, index) => ({ id: `r${index}` })), error: null })
    const secondPage = builder({ data: [{ id: 'r100' }], error: null })
    mockFrom.mockReturnValueOnce(firstPage.query).mockReturnValueOnce(secondPage.query)

    const rows = await fetchLabReservations('ws-1', '2026-12-21', '2026-12-27')

    expect(rows).toHaveLength(1001)
    expect(firstPage.calls).toContainEqual(['range', 0, 999])
    expect(secondPage.calls).toContainEqual(['range', 1000, 1999])
  })

  it('consulta auditoria de manutenção por workspace, da mais recente para a mais antiga', async () => {
    const rows = [{ id: 'a1', workspace_id: 'ws-1', block_id: 'b1', action: 'created' }]
    const q = builder({ data: rows, error: null })
    mockFrom.mockReturnValue(q.query)
    await expect(fetchLabReservationBlockAudit('ws-1')).resolves.toEqual(rows)
    expect(mockFrom).toHaveBeenCalledWith('lab_reservation_block_audit')
    expect(q.calls).toContainEqual(['eq', 'workspace_id', 'ws-1'])
    expect(q.calls).toContainEqual(['order', 'created_at', { ascending: false }])
    expect(q.calls).toContainEqual(['limit', 100])
  })

  it('consulta lista de espera por workspace com limite explícito', async () => {
    const rows = [{ id: 'w1', workspace_id: 'ws-1', status: 'aguardando' }]
    const q = builder({ data: rows, error: null })
    mockFrom.mockReturnValue(q.query)
    await expect(fetchLabWaitlistEntries('ws-1')).resolves.toEqual(rows)
    expect(mockFrom).toHaveBeenCalledWith('lab_reservation_waitlist')
    expect(q.calls).toContainEqual(['eq', 'workspace_id', 'ws-1'])
    expect(q.calls).toContainEqual(['order', 'created_at', { ascending: false }])
    expect(q.calls).toContainEqual(['limit', 100])
  })

  it('consulta histórico por reserva e workspace, do mais antigo ao mais novo', async () => {
    const q = builder({ data: [{ id: 'a1', reservation_id: 'r1', actor_name: 'NSA' }], error: null })
    mockFrom.mockReturnValue(q.query)

    await expect(fetchLabReservationAudit('ws-1', 'r1')).resolves.toEqual([
      { id: 'a1', reservation_id: 'r1', actor_name: 'NSA' },
    ])
    expect(mockFrom).toHaveBeenCalledWith('lab_reservation_audit')
    expect(q.calls).toEqual([
      ['select', 'id,workspace_id,reservation_id,actor_id,actor_name,actor_avatar,action,before_data,after_data,created_at'],
      ['eq', 'workspace_id', 'ws-1'],
      ['eq', 'reservation_id', 'r1'],
      ['order', 'created_at', { ascending: true }],
    ])
  })

  it('cria com workspace explícito e deixa created_by para auth.uid() no banco', async () => {
    const created = { id: 'r1', workspace_id: 'ws-1', created_by: 'user-1', ...input }
    const q = builder({ data: created, error: null })
    mockFrom.mockReturnValue(q.query)

    await expect(createLabReservation('ws-1', input)).resolves.toEqual(created)

    const inserted = q.calls.find(([method]) => method === 'insert')?.[1] as Record<string, unknown>
    expect(inserted).toMatchObject({ ...input, workspace_id: 'ws-1' })
    expect(inserted).not.toHaveProperty('created_by')
  })

  it('preserva IDs de laboratórios adicionais definidos pelo workspace', async () => {
    const campusWithFourLabs = { ...input, labs: ['LAB03', 'LAB04'] as typeof input.labs }
    const created = { id: 'r4', workspace_id: 'ws-mooca', created_by: 'user-1', ...campusWithFourLabs }
    const q = builder({ data: created, error: null })
    mockFrom.mockReturnValue(q.query)

    await expect(createLabReservation('ws-mooca', campusWithFourLabs)).resolves.toEqual(created)
    expect(q.calls.find(([method]) => method === 'insert')?.[1]).toMatchObject({
      workspace_id: 'ws-mooca', labs: ['LAB03', 'LAB04'],
    })
  })

  it('edita usando id e workspace e preserva o responsável original', async () => {
    const owner = 'user-owner-1'
    const updated = { id: 'r1', workspace_id: 'ws-1', created_by: owner, ...input }
    const before = builder({ data: { created_by: owner }, error: null })
    const after = builder({ data: updated, error: null })
    mockFrom.mockReturnValueOnce(before.query).mockReturnValueOnce(after.query)

    await expect(updateLabReservation('ws-1', 'r1', input)).resolves.toEqual(updated)
    expect(before.calls).toContainEqual(['select', 'created_by'])
    expect(before.calls).toContainEqual(['eq', 'id', 'r1'])
    expect(after.calls).toContainEqual(['eq', 'workspace_id', 'ws-1'])
    expect(after.calls).toContainEqual(['update', input])
  })

  it('não permite editar reserva sem responsável original', async () => {
    const before = builder({ data: { created_by: null }, error: null })
    mockFrom.mockReturnValue(before.query)
    await expect(updateLabReservation('ws-1', 'r1', input)).rejects.toThrow(/responsável válido/)
    expect(mockFrom).toHaveBeenCalledTimes(1)
  })

  it('envia o responsável autenticado explicitamente ao solicitar manutenção', async () => {
    const request = { id: 'm1', workspace_id: 'ws-1', created_by: 'user-1' }
    const q = builder({ data: request, error: null })
    mockFrom.mockReturnValue(q.query)
    await expect(createLabMaintenanceRequest('ws-1', 'user-1', {
      starts_on: '2026-12-30', ends_on: '2026-12-30', repeat_until: null,
      repeat_days: [], horario_inicio: '07:00', horario_fim: '20:00',
      labs: ['LAB01'], reason: 'Manutenção elétrica',
    })).resolves.toEqual(request)
    expect(q.calls.find(([method]) => method === 'insert')?.[1]).toMatchObject({
      workspace_id: 'ws-1', created_by: 'user-1', reason: 'Manutenção elétrica',
    })
  })

  it('cria recorrência em lote por RPC transacional', async () => {
    const series = [{ id: 'r1', created_by: 'user-1', status: 'pendente' }, { id: 'r2', created_by: 'user-1', status: 'pendente' }]
    mockRpc.mockResolvedValue({ data: series, error: null })
    const items = [input, { ...input, data: '2026-12-30' }]
    const rule = { frequency: 'weekly' as const, interval: 1 as const, until: '2027-01-06' }
    await expect(createLabReservationSeries('ws-1', items, rule)).resolves.toEqual(series)
    expect(mockRpc).toHaveBeenCalledWith('create_lab_reservation_series', {
      p_workspace_id: 'ws-1', p_items: items, p_recurrence_rule: rule,
    })
  })

  it('rejeita sem motivo antes de chamar o RPC', async () => {
    await expect(decideLabReservation('ws-1', 'r1', false, '  ')).rejects.toThrow(/motivo da rejeição/)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('decide a solicitação por RPC atômico e envia o motivo', async () => {
    const reservation = { id: 'r1', status: 'rejeitada', rejection_reason: 'Laboratório indisponível' }
    mockRpc.mockResolvedValue({ data: reservation, error: null })
    await expect(decideLabReservation('ws-1', 'r1', false, 'Laboratório indisponível')).resolves.toEqual(reservation)
    expect(mockRpc).toHaveBeenCalledWith('decide_lab_reservation', {
      p_reservation_id: 'r1',
      p_approve: false,
      p_rejection_reason: 'Laboratório indisponível',
    })
  })

  it('cancela por soft update, sem DELETE físico', async () => {
    const q = builder({ data: { id: 'r1' }, error: null })
    mockFrom.mockReturnValue(q.query)

    await expect(cancelLabReservation('ws-1', 'r1')).resolves.toBeUndefined()
    expect(q.calls).toContainEqual(['update', { status: 'cancelada' }])
    expect(q.calls).toContainEqual(['eq', 'id', 'r1'])
    expect(q.calls).toContainEqual(['eq', 'workspace_id', 'ws-1'])
    expect(q.calls).toContainEqual(['select', 'id'])
    expect(q.calls.some(([method]) => method === 'delete')).toBe(false)
  })

  it('não confirma cancelamento quando a reserva não existe ou não é acessível', async () => {
    const q = builder({ data: null, error: { message: 'PGRST116' } })
    mockFrom.mockReturnValue(q.query)
    await expect(cancelLabReservation('ws-1', 'missing')).rejects.toMatchObject({ message: 'PGRST116' })
  })

  it('falha fechado quando não há workspace selecionado', async () => {
    await expect(fetchLabReservations(undefined, '2026-12-21', '2026-12-27')).rejects.toThrow(/Selecione uma unidade/)
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('propaga conflito ou erro retornado pelo Supabase', async () => {
    const q = builder({ data: null, error: { message: 'lab_reservation_conflict' } })
    mockFrom.mockReturnValue(q.query)
    await expect(createLabReservation('ws-1', input)).rejects.toMatchObject({ message: 'lab_reservation_conflict' })
  })
})
