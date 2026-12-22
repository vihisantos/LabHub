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
  status: 'ativa' | 'cancelada' | 'concluida'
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
  const { data, error } = await db
    .from('lab_reservations')
    .select('id,workspace_id,created_by,professor,assunto,finalidade,observacoes,alunos,data,horario_inicio,horario_fim,labs,status,created_at,updated_at,created_by_name,created_by_avatar')
    .eq('workspace_id', wsId)
    .gte('data', fromDate)
    .lte('data', toDate)
    .order('data', { ascending: true })
    .order('horario_inicio', { ascending: true })
    .limit(100)
  if (error) throw error
  return (data ?? []) as LabReservation[]
}

/** Criação: created_by é preenchido pelo DEFAULT auth.uid() no banco. */
export async function createLabReservation(
  workspaceId: string | undefined,
  values: LabReservationInput,
): Promise<LabReservation> {
  const db = requireDb()
  const wsId = requireWorkspace(workspaceId)
  const { data, error } = await db
    .from('lab_reservations')
    .insert({ ...values, workspace_id: wsId })
    .select('*')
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
    .select('*')
    .single()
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
