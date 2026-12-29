import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { LogsPage } from '../LogsPage'
import type { ServerAuditLog } from '../../../core/logs/serverAuditService'

const mockUseWorkspaceLogs = vi.hoisted(() => vi.fn())
const mockUseAuditActor = vi.hoisted(() => vi.fn())

vi.mock('../../../core/logs/useServerLogs', () => ({
  useWorkspaceLogs: (...args: unknown[]) => mockUseWorkspaceLogs(...args),
}))

vi.mock('../../../core/logs/useAuditActor', () => ({
  useAuditActor: (...args: unknown[]) => mockUseAuditActor(...args),
}))

vi.mock('../../../core/workspaces/service', () => ({
  workspaceService: {
    syncFromSupabase: vi.fn(() => new Promise(() => {})),
    getAll: () => [],
  },
}))

function log(id: string, over: Partial<ServerAuditLog> = {}): ServerAuditLog {
  return {
    id,
    workspace_id: 'ws-1',
    actor_id: 'u-1',
    actor_name: 'João Silva',
    action: 'updated',
    entity: 'user',
    entity_id: 'u-1',
    entity_label: 'João Silva',
    meta: {},
    timestamp: new Date(2026, 8, 10, 10, 2, 3).toISOString(),
    ...over,
  }
}

function setLogs(logs: ServerAuditLog[], over: Record<string, unknown> = {}) {
  mockUseWorkspaceLogs.mockReturnValue({
    logs,
    loading: false,
    reload: vi.fn(),
    loadMore: vi.fn(),
    loadingMore: false,
    hasMore: false,
    ...over,
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  setLogs([])
  mockUseAuditActor.mockReturnValue({ actor: null, resolving: false, notFound: false })
})

describe('LogsPage — Auditoria Imutável (Admin)',
  () => {
    it('usa a janela de 500 registros e mantém o escopo global do ADM ABS', () => {
      setLogs([
        log('ws1', { workspace_id: 'ws-1', entity_id: 'u-a', actor_name: 'Ana' }),
        log('ws2', { workspace_id: 'ws-2', entity_id: 'u-b', actor_name: 'Bruno' }),
      ])
      render(<LogsPage />)

      expect(mockUseWorkspaceLogs).toHaveBeenCalledWith(null, 500, 50)
      expect(screen.getByText(/até 500/)).toBeTruthy()
      expect(screen.getByTestId('log-event-ws1')).toBeInTheDocument()
      expect(screen.getByTestId('log-event-ws2')).toBeInTheDocument()
    })

    it('consolida o mesmo chamado e preserva eventos, atores e segundos na expansão', () => {
      const ticket = { entity: 'ticket', entity_id: 'ticket-7', entity_label: '#7 · Lab 1' }
      setLogs([
        log('created', { ...ticket, action: 'created', actor_id: 'u-9', actor_name: 'Maria' }),
        log('claim', { ...ticket, action: 'claim', actor_id: 'u-1', actor_name: 'João' }),
        log('solo', { entity: 'user', entity_id: 'u-2' }),
      ])
      render(<LogsPage />)

      expect(screen.getByTestId('audit-flow-ticket|ws-1|ticket-7')).toBeInTheDocument()
      expect(screen.queryByTestId('log-event-claim')).toBeNull()
      expect(screen.getByTestId('log-event-solo').textContent).toMatch(
        /\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2}/,
      )

      fireEvent.click(screen.getByTestId('audit-flow-toggle-ticket|ws-1|ticket-7'))
      expect(screen.getByTestId('log-event-claim')).toHaveTextContent('João')
      expect(screen.getByTestId('log-event-created')).toHaveTextContent('Maria')
    })

    it('carrega inicialmente 50 registros e solicita a próxima página sob demanda', () => {
      const many = Array.from({ length: 205 }, (_, index) =>
        log(`page-${index}`, { entity: 'user', entity_id: `u-${index}` }),
      )
      const loadMore = vi.fn()
      setLogs(many.slice(0, 50), { loadMore, hasMore: true })
      render(<LogsPage />)

      expect(mockUseWorkspaceLogs).toHaveBeenCalledWith(null, 500, 50)
      expect(screen.getAllByTestId(/^log-event-page-/)).toHaveLength(50)
      fireEvent.click(screen.getByTestId('audit-load-more'))
      expect(loadMore).toHaveBeenCalledTimes(1)
    })

    it('@username filtra por actor_id, destaca ações e mantém o contexto do chamado', () => {
      mockUseAuditActor.mockReturnValue({
        actor: { username: 'joao', actorId: 'u-1', label: 'João' },
        resolving: false,
        notFound: false,
      })
      const ticket = { entity: 'ticket', entity_id: 't-3', entity_label: '#3 · Lab 8' }
      setLogs([
        log('mine', { ...ticket, actor_id: 'u-1', actor_name: 'João' }),
        log('theirs', { ...ticket, actor_id: 'u-2', actor_name: 'Joana' }),
        log('solo', { entity: 'user', entity_id: 'u-2', actor_id: 'u-2', actor_name: 'Joana' }),
      ])
      render(<LogsPage />)

      fireEvent.change(screen.getByLabelText('Buscar por usuário, entidade ou @username'), {
        target: { value: '@joao' },
      })

      expect(mockUseAuditActor).toHaveBeenCalledWith('joao')
      expect(screen.getByText(/Filtrando ações de @joao/)).toBeTruthy()
      expect(screen.queryByTestId('audit-flow-user|ws-1|u-2')).toBeNull()

      fireEvent.click(screen.getByTestId('audit-flow-toggle-ticket|ws-1|t-3'))
      expect(screen.getByTestId('log-event-mine')).toBeInTheDocument()
      expect(screen.getByTestId('log-event-mine').className).toContain('ring-violet-500/40')
      expect(screen.getByTestId('log-event-theirs').className).not.toContain('ring-violet-500/40')
    })

    it('permite continuar a busca quando a página atual não tem correspondências', () => {
      const loadMore = vi.fn()
      setLogs([log('page-1')], { loadMore, hasMore: true })
      render(<LogsPage />)

      fireEvent.change(screen.getByLabelText('Buscar por usuário, entidade ou @username'), {
        target: { value: 'registro-antigo' },
      })

      expect(screen.getByText('Nenhum resultado encontrado')).toBeInTheDocument()
      fireEvent.click(screen.getByTestId('audit-load-more'))
      expect(loadMore).toHaveBeenCalledTimes(1)
    })

    it('@username não resolvido não mostra ações por similaridade de nome', () => {
      mockUseAuditActor.mockReturnValue({ actor: null, resolving: false, notFound: true })
      setLogs([log('a', { actor_name: 'Joana Silva' })])
      render(<LogsPage />)

      fireEvent.change(screen.getByLabelText('Buscar por usuário, entidade ou @username'), {
        target: { value: '@joao' },
      })

      expect(screen.getByText(/Nenhuma ação encontrada para @joao/)).toBeTruthy()
      expect(screen.queryByTestId('log-event-a')).toBeNull()
    })
  },
)
