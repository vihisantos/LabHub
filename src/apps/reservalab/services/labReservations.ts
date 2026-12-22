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
  created_at: string
  updated_at: string
  created_by_name: string | null
  created_by_avatar: string | null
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

function requireDb() {
  if (!defaultDb) throw new Error('Supabase não configurado. Verifique as variáveis de ambiente.')
  return defaultDb
}

function requireWorkspace(workspaceId?: string) {
  const id = String(workspaceId ?? '').trim()
  if (!id) throw new Error('Selecione uma unidade antes de consultar ou salvar reservas.')
  return id
}

/** Leitura real da agenda. RLS aplica o isolamento da membership no workspace. */
export async function fetchLabReservations(
  workspaceId: string | undefined,
  fromDate: string,
  toDate: string,
): Promise<LabReservation[]> {
  const db = requireDb()
  const wsId = requireWorkspace(workspaceId)
  const pageSize = 100
  const maxRows = 2000
  const rows: LabReservation[] = []

  for (let offset = 0; offset < maxRows; offset += pageSize) {
    const { data, error } = await db
      .from('lab_reservations')
      .select('id,workspace_id,created_by,professor,assunto,finalidade,observacoes,alunos,data,horario_inicio,horario_fim,labs,status,created_at,updated_at,created_by_name,created_by_avatar,rejection_reason,decided_by,decided_at')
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
    if (page.length < pageSize) return rows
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
  return rows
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
    .select('id,workspace_id,created_by,professor,assunto,finalidade,observacoes,alunos,data,horario_inicio,horario_fim,labs,status,created_at,updated_at,created_by_name,created_by_avatar,rejection_reason,decided_by,decided_at')
    .single()
  if (error) throw error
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
  const { data, error } = await db
    .from('lab_reservations')
    .update(values)
    .eq('id', id)
    .eq('workspace_id', wsId)
    .select('id,workspace_id,created_by,professor,assunto,finalidade,observacoes,alunos,data,horario_inicio,horario_fim,labs,status,created_at,updated_at,created_by_name,created_by_avatar,rejection_reason,decided_by,decided_at')
    .single()
  if (error) throw error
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
