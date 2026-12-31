import { defaultDb } from '../../../lib/supabase'

export type LabId = `LAB${string}`

export interface LabReservation {
  id: string
  workspace_id: string
  created_by: string
  professor: string
  assunto: string
  finalidade: string
  observacoes: string
  alunos: number | null
  data: string
  horario_inicio: string
  horario_fim: string
  labs: LabId[]
  status: 'pendente' | 'ativa' | 'rejeitada' | 'cancelada' | 'concluida'
  rejection_reason: string | null
  decided_by: string | null
  decided_at: string | null
  decided_by_name?: string | null
  decided_by_avatar?: string | null
  recurrence_group_id?: string | null
  recurrence_rule?: Record<string, unknown> | null
  recurrence_until?: string | null
  created_at: string
  updated_at: string
  created_by_name?: string | null
  created_by_avatar?: string | null
}

export interface LabReservationBlock {
  id: string
  workspace_id: string
  created_by: string
  starts_on: string
  ends_on: string
  repeat_until: string | null
  repeat_days: number[]
  horario_inicio: string
  horario_fim: string
  labs: LabId[]
  reason: string
  status: 'ativa' | 'cancelada'
  created_at: string
  updated_at: string
}

export interface LabReservationMaintenanceRequest {
  id: string
  workspace_id: string
  created_by: string
  starts_on: string
  ends_on: string
  repeat_until: string | null
  repeat_days: number[]
  horario_inicio: string
  horario_fim: string
  labs: LabId[]
  reason: string
  status: 'pendente' | 'aprovada' | 'recusada' | 'cancelada'
  rejection_reason: string | null
  reviewed_by: string | null
  reviewed_at: string | null
  notify_professors: boolean | null
  affected_reservation_ids: string[]
  created_block_id: string | null
  created_at: string
  updated_at: string
}

export type LabReservationMaintenanceInput = Pick<
  LabReservationMaintenanceRequest,
  'starts_on' | 'ends_on' | 'repeat_until' | 'repeat_days' | 'horario_inicio' | 'horario_fim' | 'labs' | 'reason'
>

export interface LabReservationBlockAudit {
  id: string
  workspace_id: string
  block_id: string
  actor_id: string | null
  actor_name: string
  actor_avatar: string | null
  action: 'created' | 'updated' | 'cancelled'
  before_data: Record<string, unknown> | null
  after_data: Record<string, unknown>
  created_at: string
}

export interface LabReservationWaitlistInput {
  data: string
  horario_inicio: string
  horario_fim: string
  labs: LabId[]
}

export interface LabReservationWaitlistEntry {
  id: string
  workspace_id: string
  created_by: string
  data: string
  horario_inicio: string
  horario_fim: string
  labs: LabId[]
  status: 'aguardando' | 'notificada' | 'cancelada'
  notified_at: string | null
  created_at: string
}

export interface LabReservationPublicRequest {
  id: string
  workspace_id: string
  requester_user_id: string | null
  requester_name: string
  requester_email: string
  professor: string
  assunto: string
  finalidade: string
  observacoes: string
  alunos: number | null
  data: string
  horario_inicio: string
  horario_fim: string
  labs: LabId[]
  status: 'pendente' | 'aprovada' | 'recusada'
  rejection_reason: string | null
  decided_by: string | null
  decided_at: string | null
  reservation_id: string | null
  created_at: string
}

export interface LabReservationAudit {
  id: string
  workspace_id: string
  reservation_id: string
  actor_id: string | null
  actor_name: string
  actor_avatar: string | null
  action: 'created' | 'updated' | 'cancelled' | 'completed'
  before_data: Record<string, unknown> | null
  after_data: Record<string, unknown>
  created_at: string
}

export interface LabReservationInput {
  professor: string
  assunto: string
  finalidade: string
  observacoes?: string
  alunos?: number | null
  data: string
  horario_inicio: string
  horario_fim: string
  labs: LabId[]
}

/** Cria uma série inteira em uma transação; qualquer conflito cancela todas as ocorrências. */
export async function createLabReservationSeries(
  workspaceId: string | undefined,
  items: LabReservationInput[],
  recurrenceRule: { frequency: 'weekly'; interval: 1 | 2; until: string },
): Promise<LabReservation[]> {
  const db = requireDb()
  const wsId = requireWorkspace(workspaceId)
  if (!items.length || items.length > 52) throw new Error('A recorrência deve conter de 1 a 52 ocorrências.')
  const { data, error } = await db.rpc('create_lab_reservation_series', {
    p_workspace_id: wsId,
    p_items: items,
    p_recurrence_rule: recurrenceRule,
  })
  if (error) throw error
  const reservations = (data ?? []) as LabReservation[]
  if (reservations.some((reservation) => !reservation.created_by)) {
    throw new Error('lab_reservation_owner_missing: uma ocorrência da série foi criada sem responsável.')
  }
  return reservations
}

/** Consulta somente bloqueios ativos que cruzam o intervalo visível. */
export async function fetchLabReservationBlocks(
  workspaceId: string | undefined,
  fromDate: string,
  toDate: string,
): Promise<LabReservationBlock[]> {
  const db = requireDb()
  const wsId = requireWorkspace(workspaceId)
  const { data, error } = await db
    .from('lab_reservation_blocks')
    .select('id,workspace_id,created_by,starts_on,ends_on,repeat_until,repeat_days,horario_inicio,horario_fim,labs,reason,status,created_at,updated_at')
    .eq('workspace_id', wsId)
    .eq('status', 'ativa')
    .lte('starts_on', toDate)
    .or(`repeat_until.gte.${fromDate},ends_on.gte.${fromDate}`)
    .order('starts_on', { ascending: true })
  if (error) throw error
  return (data ?? []) as LabReservationBlock[]
}

export async function fetchPendingLabMaintenanceRequests(
  workspaceId: string | undefined,
): Promise<LabReservationMaintenanceRequest[]> {
  const db = requireDb()
  const wsId = requireWorkspace(workspaceId)
  const pageSize = 1000
  const maxRows = 10000
  const rows: LabReservationMaintenanceRequest[] = []
  for (let offset = 0; offset < maxRows; offset += pageSize) {
    const { data, error } = await db
      .from('lab_reservation_maintenance_requests')
      .select('id,workspace_id,created_by,starts_on,ends_on,repeat_until,repeat_days,horario_inicio,horario_fim,labs,reason,status,rejection_reason,reviewed_by,reviewed_at,notify_professors,affected_reservation_ids,created_block_id,created_at,updated_at')
      .eq('workspace_id', wsId)
      .eq('status', 'pendente')
      .order('created_at', { ascending: true })
      .range(offset, offset + pageSize - 1)
    if (error) throw error
    const page = (data ?? []) as LabReservationMaintenanceRequest[]
    rows.push(...page)
    if (page.length < pageSize) return rows
  }
  throw new Error('A fila de manutenção excedeu 10.000 pedidos. Reduza o escopo e tente novamente.')
}

export async function createLabMaintenanceRequest(
  workspaceId: string | undefined,
  requesterUserId: string,
  values: LabReservationMaintenanceInput,
): Promise<LabReservationMaintenanceRequest> {
  const db = requireDb()
  const wsId = requireWorkspace(workspaceId)
  const userId = String(requesterUserId ?? '').trim()
  if (!userId) throw new Error('lab_maintenance_auth_required: sessão sem usuário autenticado.')
  const { data, error } = await db
    .from('lab_reservation_maintenance_requests')
    .insert({ ...values, workspace_id: wsId, created_by: userId })
    .select('id,workspace_id,created_by,starts_on,ends_on,repeat_until,repeat_days,horario_inicio,horario_fim,labs,reason,status,rejection_reason,reviewed_by,reviewed_at,notify_professors,affected_reservation_ids,created_block_id,created_at,updated_at')
    .single()
  if (error) throw error
  return data as LabReservationMaintenanceRequest
}

export async function decideLabMaintenanceRequest(
  requestId: string,
  approve: boolean,
  options: {
    rejectionReason?: string
    confirmCancellations?: boolean
    confirmedReservationIds?: string[]
    notifyProfessors?: boolean
  } = {},
): Promise<LabReservationMaintenanceRequest> {
  const db = requireDb()
  const { data, error } = await db.rpc('decide_lab_reservation_maintenance_request', {
    p_request_id: requestId,
    p_approve: approve,
    p_rejection_reason: options.rejectionReason ?? null,
    p_confirm_cancellations: options.confirmCancellations ?? false,
    p_confirmed_reservation_ids: options.confirmedReservationIds ?? [],
    p_notify_professors: options.notifyProfessors ?? false,
  })
  if (error) throw error
  return data as LabReservationMaintenanceRequest
}

export async function fetchLabReservationBlockAudit(
  workspaceId: string | undefined,
): Promise<LabReservationBlockAudit[]> {
  const db = requireDb()
  const wsId = requireWorkspace(workspaceId)
  const { data, error } = await db
    .from('lab_reservation_block_audit')
    .select('id,workspace_id,block_id,actor_id,actor_name,actor_avatar,action,before_data,after_data,created_at')
    .eq('workspace_id', wsId)
    .order('created_at', { ascending: false })
    .limit(100)
  if (error) throw error
  return (data ?? []) as LabReservationBlockAudit[]
}

export async function fetchLabReservationPublicRequests(workspaceId: string | undefined): Promise<LabReservationPublicRequest[]> {
  const db = requireDb()
  const wsId = requireWorkspace(workspaceId)
  const pageSize = 1000
  const maxRows = 10000
  const rows: LabReservationPublicRequest[] = []
  for (let offset = 0; offset < maxRows; offset += pageSize) {
    const { data, error } = await db
      .from('lab_reservation_requests')
      .select('id,workspace_id,requester_user_id,requester_name,requester_email,professor,assunto,finalidade,observacoes,alunos,data,horario_inicio,horario_fim,labs,status,rejection_reason,decided_by,decided_at,reservation_id,created_at')
      .eq('workspace_id', wsId)
      .eq('status', 'pendente')
      .order('created_at', { ascending: true })
      .range(offset, offset + pageSize - 1)
    if (error) throw error
    const page = (data ?? []) as LabReservationPublicRequest[]
    rows.push(...page)
    if (page.length < pageSize) return rows
  }
  throw new Error('A fila de pedidos públicos excedeu 10.000 itens. Reduza o escopo e tente novamente.')
}

export async function decideLabReservationPublicRequest(
  workspaceId: string | undefined,
  requestId: string,
  approve: boolean,
  rejectionReason?: string,
): Promise<LabReservationPublicRequest> {
  const db = requireDb()
  requireWorkspace(workspaceId)
  if (!approve && String(rejectionReason ?? '').trim().length < 3) {
    throw new Error('Informe o motivo da recusa (mínimo de 3 caracteres).')
  }
  const { data, error } = await db.rpc('decide_lab_reservation_request', {
    p_request_id: requestId,
    p_approve: approve,
    p_rejection_reason: approve ? null : rejectionReason?.trim(),
  })
  if (error) throw error
  return data as LabReservationPublicRequest
}

export async function fetchLabWaitlistEntries(
  workspaceId: string | undefined,
): Promise<LabReservationWaitlistEntry[]> {
  const db = requireDb()
  const wsId = requireWorkspace(workspaceId)
  const { data, error } = await db
    .from('lab_reservation_waitlist')
    .select('id,workspace_id,created_by,data,horario_inicio,horario_fim,labs,status,notified_at,created_at')
    .eq('workspace_id', wsId)
    .order('created_at', { ascending: false })
    .limit(100)
  if (error) throw error
  return (data ?? []) as LabReservationWaitlistEntry[]
}

export async function createLabWaitlistEntry(
  workspaceId: string | undefined,
  values: LabReservationWaitlistInput,
): Promise<LabReservationWaitlistEntry> {
  const db = requireDb()
  const wsId = requireWorkspace(workspaceId)
  const { data, error } = await db
    .from('lab_reservation_waitlist')
    .insert({ ...values, workspace_id: wsId })
    .select('id,workspace_id,created_by,data,horario_inicio,horario_fim,labs,status,notified_at,created_at')
    .single()
  if (error) throw error
  return data as LabReservationWaitlistEntry
}

export async function cancelLabWaitlistEntry(workspaceId: string | undefined, id: string): Promise<boolean> {
  const db = requireDb()
  requireWorkspace(workspaceId)
  const { data, error } = await db.rpc('cancel_lab_waitlist_entry', { p_waitlist_id: id })
  if (error) throw error
  return Boolean(data)
}

function requireDb() {
  if (!defaultDb) throw new Error('Supabase não configurado. Verifique as variáveis de ambiente.')
  return defaultDb
}

function requireWorkspace(workspaceId?: string) {
  const id = String(workspaceId ?? '').trim()
  if (!id) throw new Error('Selecione uma unidade antes de consultar ou salvar reservas.')
  return id
}

type ReservationProfile = { id: string; name: string | null; avatar: string | null }

const reservationProfileCache = new Map<string, { value: ReservationProfile; expiresAt: number }>()
const PROFILE_CACHE_TTL_MS = 5 * 60 * 1000
const PROFILE_CACHE_MAX = 500

/** Resolve responsáveis em lote, respeitando a RLS de profiles e evitando N+1. */
async function hydrateReservationProfiles(rows: LabReservation[]): Promise<LabReservation[]> {
  const ids = [...new Set(rows.flatMap((row) => [row.created_by, row.decided_by]).filter((id): id is string => Boolean(id)))]
  if (!ids.length) return rows

  const now = Date.now()
  const missing = ids.filter((id) => {
    const cached = reservationProfileCache.get(id)
    if (cached && cached.expiresAt > now) return false
    if (cached) reservationProfileCache.delete(id)
    return true
  })

  if (missing.length) {
    try {
      // Limita o tamanho do IN e faz uma consulta por lote, nunca uma por reserva.
      for (let offset = 0; offset < missing.length; offset += 100) {
        const batch = missing.slice(offset, offset + 100)
        const { data, error } = await requireDb()
          .from('profiles')
          .select('id,name,avatar')
          .in('id', batch)
        if (error) throw error
        for (const profile of (data ?? []) as ReservationProfile[]) {
          if (!profile?.id) continue
          reservationProfileCache.delete(profile.id)
          reservationProfileCache.set(profile.id, { value: profile, expiresAt: now + PROFILE_CACHE_TTL_MS })
        }
      }
    } catch (error) {
      // Perfil é enriquecimento visual: uma falha de RLS/perfil não pode derrubar a agenda.
      console.warn('Não foi possível carregar os perfis dos responsáveis pelas reservas:', error)
    }
  }

  // Limite FIFO para impedir crescimento indefinido durante sessões longas.
  while (reservationProfileCache.size > PROFILE_CACHE_MAX) {
    const oldest = reservationProfileCache.keys().next().value
    if (!oldest) break
    reservationProfileCache.delete(oldest)
  }

  return rows.map((row) => {
    const profile = reservationProfileCache.get(row.created_by)?.value
    return {
      ...row,
      created_by_name: profile?.name ?? row.created_by_name ?? null,
      created_by_avatar: reservationProfileCache.get(row.created_by)?.value.avatar ?? row.created_by_avatar ?? null,
      decided_by_name: row.decided_by ? (reservationProfileCache.get(row.decided_by)?.value.name ?? null) : null,
      decided_by_avatar: row.decided_by ? (reservationProfileCache.get(row.decided_by)?.value.avatar ?? null) : null,
    }
  })
}

/** Fila completa de solicitações internas pendentes, sem limitar à semana visível da agenda. */
export async function fetchPendingLabReservations(workspaceId: string | undefined): Promise<LabReservation[]> {
  const db = requireDb()
  const wsId = requireWorkspace(workspaceId)
  const pageSize = 1000
  const maxRows = 10000
  const rows: LabReservation[] = []
  for (let offset = 0; offset < maxRows; offset += pageSize) {
    const { data, error } = await db
      .from('lab_reservations')
      .select('id,workspace_id,created_by,professor,assunto,finalidade,observacoes,alunos,data,horario_inicio,horario_fim,labs,status,created_at,updated_at,rejection_reason,decided_by,decided_at,recurrence_group_id,recurrence_rule,recurrence_until')
      .eq('workspace_id', wsId)
      .eq('status', 'pendente')
      .order('created_at', { ascending: true })
      .range(offset, offset + pageSize - 1)
    if (error) throw error
    const page = (data ?? []) as LabReservation[]
    rows.push(...page)
    if (page.length < pageSize) return hydrateReservationProfiles(rows)
  }
  throw new Error('A fila de reservas pendentes excedeu 10.000 itens. Reduza o escopo e tente novamente.')
}

/** Reservas ativas nas datas da fila, para sinalização visual de conflitos. */
export async function fetchActiveLabReservationsOnDates(
  workspaceId: string | undefined,
  dates: string[],
): Promise<LabReservation[]> {
  const db = requireDb()
  const wsId = requireWorkspace(workspaceId)
  const uniqueDates = [...new Set(dates.filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date)))]
  if (!uniqueDates.length) return []
  const pageSize = 1000
  const maxRows = 10000
  const rows: LabReservation[] = []
  for (let offset = 0; offset < maxRows; offset += pageSize) {
    const { data, error } = await db
      .from('lab_reservations')
      .select('id,workspace_id,created_by,professor,assunto,finalidade,observacoes,alunos,data,horario_inicio,horario_fim,labs,status,created_at,updated_at,rejection_reason,decided_by,decided_at,recurrence_group_id,recurrence_rule,recurrence_until')
      .eq('workspace_id', wsId)
      .eq('status', 'ativa')
      .in('data', uniqueDates)
      .order('data', { ascending: true })
      .order('horario_inicio', { ascending: true })
      .range(offset, offset + pageSize - 1)
    if (error) throw error
    const page = (data ?? []) as LabReservation[]
    rows.push(...page)
    if (page.length < pageSize) return hydrateReservationProfiles(rows)
  }
  throw new Error('A consulta de conflitos excedeu 10.000 reservas. Reduza o intervalo e tente novamente.')
}

/** Leitura real da agenda. RLS aplica o isolamento da membership no workspace. */
export async function fetchLabReservations(
  workspaceId: string | undefined,
  fromDate: string,
  toDate: string,
): Promise<LabReservation[]> {
  const db = requireDb()
  const wsId = requireWorkspace(workspaceId)
  const pageSize = 1000
  const maxRows = 2000
  const rows: LabReservation[] = []

  for (let offset = 0; offset < maxRows; offset += pageSize) {
    const { data, error } = await db
      .from('lab_reservations')
      .select('id,workspace_id,created_by,professor,assunto,finalidade,observacoes,alunos,data,horario_inicio,horario_fim,labs,status,created_at,updated_at,rejection_reason,decided_by,decided_at,recurrence_group_id,recurrence_rule,recurrence_until')
      .eq('workspace_id', wsId)
      .gte('data', fromDate)
      .lte('data', toDate)
      .order('data', { ascending: true })
      .order('horario_inicio', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + pageSize - 1)
    if (error) throw error
    const page = (data ?? []) as LabReservation[]
    rows.push(...page)
    if (page.length < pageSize) return hydrateReservationProfiles(rows)
  }

  const { data: overflow, error: overflowError } = await db
    .from('lab_reservations')
    .select('id')
    .eq('workspace_id', wsId)
    .gte('data', fromDate)
    .lte('data', toDate)
    .range(maxRows, maxRows)
  if (overflowError) throw overflowError
  if ((overflow ?? []).length > 0) {
    throw new Error('A consulta da agenda excedeu 2.000 reservas no período. Reduza o intervalo para carregar os dados com segurança.')
  }
  return hydrateReservationProfiles(rows)
}

/** Criação: created_by é preenchido pelo DEFAULT auth.uid() no banco. */
export async function createLabReservation(
  workspaceId: string | undefined,
  values: LabReservationInput,
  initialStatus: 'pendente' | 'ativa' = 'pendente',
): Promise<LabReservation> {
  const db = requireDb()
  const wsId = requireWorkspace(workspaceId)
  const { data, error } = await db
    .from('lab_reservations')
    .insert({ ...values, workspace_id: wsId, status: initialStatus })
    .select('id,workspace_id,created_by,professor,assunto,finalidade,observacoes,alunos,data,horario_inicio,horario_fim,labs,status,created_at,updated_at,rejection_reason,decided_by,decided_at,recurrence_group_id,recurrence_rule,recurrence_until')
    .single()
  if (error) throw error
  if (!data?.created_by) throw new Error('lab_reservation_owner_missing: o banco não retornou o responsável da reserva criada.')
  return data as LabReservation
}

/** Atualização restrita por id + workspace; RLS valida a Action lab.manage. */
export async function updateLabReservation(
  workspaceId: string | undefined,
  id: string,
  values: LabReservationInput,
): Promise<LabReservation> {
  const db = requireDb()
  const wsId = requireWorkspace(workspaceId)
  // Read the original owner before editing. The owner is immutable and must
  // survive every edit, reschedule, and status transition.
  const { data: before, error: beforeError } = await db
    .from('lab_reservations')
    .select('created_by')
    .eq('id', id)
    .eq('workspace_id', wsId)
    .single()
  if (beforeError) throw beforeError
  if (!before?.created_by) throw new Error('lab_reservation_owner_missing: a reserva não possui responsável válido; edição bloqueada.')

  // Never accept created_by from callers, even if an untyped payload reaches this service.
  const { created_by: _ignoredOwner, ...editableValues } = values as LabReservationInput & { created_by?: string }
  const { data, error } = await db
    .from('lab_reservations')
    .update(editableValues)
    .eq('id', id)
    .eq('workspace_id', wsId)
    .select('id,workspace_id,created_by,professor,assunto,finalidade,observacoes,alunos,data,horario_inicio,horario_fim,labs,status,created_at,updated_at,rejection_reason,decided_by,decided_at,recurrence_group_id,recurrence_rule,recurrence_until')
    .single()
  if (error) throw error
  if (!data?.created_by || data.created_by !== before.created_by) {
    throw new Error('lab_reservation_owner_changed: a edição não preservou o responsável original.')
  }
  return data as LabReservation
}

/** Aprovação/rejeição atômica no banco; apenas Apoio Acadêmico/ADM pode decidir. */
export async function decideLabReservation(
  workspaceId: string | undefined,
  id: string,
  approve: boolean,
  rejectionReason?: string,
): Promise<LabReservation> {
  const db = requireDb()
  requireWorkspace(workspaceId)
  if (!approve && String(rejectionReason ?? '').trim().length < 3) {
    throw new Error('Informe o motivo da rejeição (mínimo de 3 caracteres).')
  }
  const { data, error } = await db.rpc('decide_lab_reservation', {
    p_reservation_id: id,
    p_approve: approve,
    p_rejection_reason: approve ? null : rejectionReason?.trim(),
  })
  if (error) throw error
  return data as LabReservation
}

/** Cancelamento é soft update; o banco não concede DELETE físico. */
export async function cancelLabReservation(workspaceId: string | undefined, id: string): Promise<void> {
  const db = requireDb()
  const wsId = requireWorkspace(workspaceId)
  const { error } = await db
    .from('lab_reservations')
    .update({ status: 'cancelada' })
    .eq('id', id)
    .eq('workspace_id', wsId)
    .select('id')
    .single()
  if (error) throw error
}


/** Histórico append-only; RLS limita a consulta ao Apoio Acadêmico/ADM autorizado. */
export async function fetchLabReservationAudit(
  workspaceId: string | undefined,
  reservationId: string,
): Promise<LabReservationAudit[]> {
  const db = requireDb()
  const wsId = requireWorkspace(workspaceId)
  const { data, error } = await db
    .from('lab_reservation_audit')
    .select('id,workspace_id,reservation_id,actor_id,actor_name,actor_avatar,action,before_data,after_data,created_at')
    .eq('workspace_id', wsId)
    .eq('reservation_id', reservationId)
    .order('created_at', { ascending: true })
  if (error) throw error
  return (data ?? []) as LabReservationAudit[]
}
