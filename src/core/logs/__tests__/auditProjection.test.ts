import { describe, it, expect } from 'vitest'
import {
  buildAuditFlows,
  flowHasActor,
  flowMatchesText,
  formatAuditTimestampFull,
  parseAuditQuery,
} from '../auditProjection'
import type { ServerAuditLog } from '../serverAuditService'

function log(id: string, over: Partial<ServerAuditLog> = {}): ServerAuditLog {
  return {
    id,
    workspace_id: 'ws-1',
    actor_id: 'u-1',
    actor_name: 'João Silva',
    action: 'updated',
    entity: 'ticket',
    entity_id: 'ticket-1',
    entity_label: '#12 · Lab 3',
    meta: { changes: ['status'] },
    timestamp: new Date(2026, 8, 10, 10, 2, 3).toISOString(),
    ...over,
  }
}

const at = (h: number, m: number, s: number): string =>
  new Date(2026, 8, 10, h, m, s).toISOString()

describe('projeção de auditoria (somente leitura)', () => {
  it('agrupa eventos reais do mesmo chamado por entity_id estável, sem tocar nos eventos originais', () => {
    const originals = [
      log('created', {
        action: 'created',
        actor_id: 'u-reporter',
        actor_name: 'Maria',
        timestamp: at(10, 2, 3),
      }),
      log('claimed', {
        action: 'claim',
        actor_id: 'u-1',
        actor_name: 'João Silva',
        timestamp: at(10, 1, 42),
      }),
      log('commented', {
        action: 'commented',
        actor_id: 'u-2',
        actor_name: 'Joana Silva',
        timestamp: at(10, 3, 7),
      }),
    ]
    const snapshot = originals.map((event) => ({ ...event }))

    const flows = buildAuditFlows(originals)

    expect(flows).toHaveLength(1)
    expect(flows[0].isTicketFlow).toBe(true)
    expect(flows[0].objectId).toBe('ticket-1')
    expect(flows[0].events.map((event) => event.id)).toEqual([
      'claimed',
      'created',
      'commented',
    ])
    expect(flows[0].events.map((event) => event.actor_id)).toEqual([
      'u-1',
      'u-reporter',
      'u-2',
    ])
    expect(flows[0].events.map((event) => event.action)).toEqual([
      'claim',
      'created',
      'commented',
    ])
    expect(flows[0].events[0].meta).toBe(originals[1].meta)
    expect(originals).toEqual(snapshot)
  })

  it('não agrupa por nome, rótulo ou proximidade de horário; separa ids e workspaces distintos', () => {
    const flows = buildAuditFlows([
      log('a', { entity_id: 'ticket-1', entity_label: 'Mesmo rótulo', timestamp: at(10, 0, 0) }),
      log('b', { entity_id: 'ticket-2', entity_label: 'Mesmo rótulo', timestamp: at(10, 0, 1) }),
      log('c', { entity_id: 'ticket-1', workspace_id: 'ws-2', timestamp: at(10, 0, 2) }),
      log('d', {
        entity: 'user',
        entity_id: 'u-1',
        actor_name: 'João Silva',
        entity_label: 'Mesmo rótulo',
        timestamp: at(10, 0, 3),
      }),
    ])

    expect(flows).toHaveLength(4)
    expect(flows.map((flow) => [flow.workspaceId, flow.objectId])).toEqual([
      ['ws-1', 'u-1'],
      ['ws-2', 'ticket-1'],
      ['ws-1', 'ticket-2'],
      ['ws-1', 'ticket-1'],
    ])
    expect(flows.find((flow) => flow.objectId === 'u-1')?.isTicketFlow).toBe(false)
  })

  it('mantém eventos sem identificador de chamado como registros individuais', () => {
    const flows = buildAuditFlows([
      log('sem-id', { entity: 'ticket', entity_id: '' }),
      log('outro', { entity: 'user', entity_id: 'u-1' }),
    ])
    expect(flows).toHaveLength(2)
    expect(flows.every((flow) => flow.events.length === 1)).toBe(true)
    expect(flows.every((flow) => !flow.isTicketFlow)).toBe(true)
  })

  it('exibe data/hora DD/MM/YYYY HH:mm:ss com segundos', () => {
    expect(formatAuditTimestampFull(at(10, 2, 3))).toBe('10/09/2026 10:02:03')
    expect(formatAuditTimestampFull('invalida')).toBe('—')
  })

  it('separa @username do texto livre', () => {
    expect(parseAuditQuery('@joao.silva comentou')).toEqual({
      actorUsername: 'joao.silva',
      text: 'comentou',
    })
    expect(parseAuditQuery('joao.silva')).toEqual({
      actorUsername: null,
      text: 'joao.silva',
    })
    expect(parseAuditQuery('')).toEqual({ actorUsername: null, text: '' })
  })

  it('filtra por ator id, não por snapshop de nome similar, e preserva busca textual comum', () => {
    const flow = buildAuditFlows([
      log('joao', { actor_id: 'u-1', actor_name: 'João Silva' }),
    ])[0]
    const joana = buildAuditFlows([
      log('joana', { actor_id: 'u-2', actor_name: 'Joana Silva' }),
    ])[0]

    expect(flowHasActor(flow, 'u-1')).toBe(true)
    expect(flowHasActor(flow, 'u-2')).toBe(false)
    expect(flowHasActor(joana, 'u-1')).toBe(false)
    expect(flowMatchesText(flow, 'Joana Silva')).toBe(false)
    expect(flowMatchesText(flow, 'ticket-1')).toBe(true)
  })
})
