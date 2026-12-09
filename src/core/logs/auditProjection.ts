import type { ServerAuditLog } from './serverAuditService'

/**
 * Projeção de LEITURA da Auditoria Imutável. Nada aqui grava, apaga ou altera
 * eventos: `app_audit_logs` continua append-only e cada linha original segue
 * disponível na expansão do fluxo.
 *
 * A chave de agrupamento é o identificador estável já presente no payload dos
 * eventos reais de Chamados: `entity === 'ticket'` + `entity_id` (UUID do
 * chamado, gravado como texto). `workspace_id` faz parte da chave para que
 * eventos de unidades diferentes nunca sejam consolidados. Qualquer evento sem
 * esse par permanece como registro individual.
 */
export interface AuditFlow {
  key: string
  entity: string
  objectId: string
  label: string
  workspaceId: string | null
  isTicketFlow: boolean
  /** Eventos originais, em ordem cronológica crescente (cópia da referência). */
  events: ServerAuditLog[]
}

const ACTOR_TOKEN = /(?:^|\s)@([A-Za-z0-9][A-Za-z0-9._-]*)/g
const ALL_ACTOR_TOKENS = /@[A-Za-z0-9][A-Za-z0-9._-]*/g

/** Extrai `@username` como filtro de ator; o restante continua sendo texto livre. */
export function parseAuditQuery(query: string): { actorUsername: string | null; text: string } {
  const match = ACTOR_TOKEN.exec(query)
  ACTOR_TOKEN.lastIndex = 0
  const actorUsername = match?.[1] ?? null
  const text = query.replace(ALL_ACTOR_TOKENS, ' ').trim()
  return { actorUsername, text }
}

/** `DD/MM/YYYY HH:mm:ss` em hora local, com segundos explícitos. */
export function formatAuditTimestampFull(iso: string): string {
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime())) return '—'
  const two = (value: number): string => String(value).padStart(2, '0')
  return (
    `${two(date.getDate())}/${two(date.getMonth() + 1)}/${date.getFullYear()} ` +
    `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`
  )
}

function timestampOf(log: ServerAuditLog): number {
  const value = new Date(log.timestamp).getTime()
  return Number.isFinite(value) ? value : 0
}

/** Agrupa somente por identificador estável; nunca por nome, texto ou horário. */
export function buildAuditFlows(logs: readonly ServerAuditLog[]): AuditFlow[] {
  const flows: AuditFlow[] = []
  const byKey = new Map<string, AuditFlow>()

  logs.forEach((log, index) => {
    const stableTicketId =
      log.entity === 'ticket' && typeof log.entity_id === 'string' && log.entity_id.trim() !== ''
        ? log.entity_id.trim()
        : null
    const isTicketFlow = stableTicketId !== null
    const key = isTicketFlow
      ? `ticket|${log.workspace_id ?? ''}|${stableTicketId}`
      : `event|${log.id}|${index}`

    let flow = byKey.get(key)
    if (!flow) {
      flow = {
        key,
        entity: log.entity,
        objectId: stableTicketId ?? log.entity_id,
        label: log.entity_label,
        workspaceId: log.workspace_id ?? null,
        isTicketFlow,
        events: [],
      }
      byKey.set(key, flow)
      flows.push(flow)
    }
    flow.events.push(log)
  })

  for (const flow of flows) {
    flow.events.sort((a, b) => timestampOf(a) - timestampOf(b) || a.id.localeCompare(b.id))
  }
  flows.sort(
    (a, b) =>
      timestampOf(b.events[b.events.length - 1]) -
        timestampOf(a.events[a.events.length - 1]) || a.key.localeCompare(b.key),
  )
  return flows
}

/** Busca textual segura: nunca consulta `meta` (JSONB) nem faz ILIKE na auditoria. */
export function flowMatchesText(flow: AuditFlow, text: string): boolean {
  const q = text.trim().toLocaleLowerCase('pt-BR')
  if (q === '') return true
  return flow.events.some((log) =>
    [log.actor_name, log.action, log.entity, log.entity_label, log.entity_id]
      .join(' ')
      .toLocaleLowerCase('pt-BR')
      .includes(q),
  )
}

/** Fluxos que contêm pelo menos uma ação do ator resolvido (contexto preservado). */
export function flowHasActor(flow: AuditFlow, actorId: string): boolean {
  return flow.events.some((log) => log.actor_id === actorId)
}
