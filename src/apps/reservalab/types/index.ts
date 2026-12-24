export interface LaboratorioReserva {
  horario: string
  responsavel: string
  observacao: string
  reserva_feita_por: string
  alunos: number
  labs: string[]
  lab: string
  data: string
  /** Identificador da reserva no Supabase (quando disponível). */
  reservation_id?: string | null
  /** Minutos desde meia-noite (backend). Ausente quando o horário não é declarado. */
  horario_inicio?: number | null
  horario_fim?: number | null
}

export interface TabletReserva {
  /** uuid (Supabase) */
  id: string
  sala: string
  quantidade_tablets: number
  professor: string
  horario_inicio: string
  horario_fim: string
  finalidade: string
  reservado_por: string
  status: string
  workspace_id?: string
  recurrence_group_id?: string | null
  recurrence_type?: 'weekly' | 'monthly' | null
  recurrence_until?: string | null
  cancelled_at?: string | null
}

export interface LabReservationsDashboardData {
  lab1_reservas: LaboratorioReserva[]
  lab2_reservas: LaboratorioReserva[]
  /** Reservas do dia agrupadas por lab normalizado (LAB01, LAB02, ... LAB0N) */
  lab_reservas?: Record<string, LaboratorioReserva[]>
  /** Labs normalizados em ordem numérica */
  labs?: string[]
  /** Quantidade de labs configurada no workspace */
  reservas_semana: LaboratorioReserva[]
}

export interface HealthResponse {
  status: string
  reservas_lab_source?: 'supabase'
  reservas_lab_table?: 'lab_reservations'
}

export interface TransformedReservation {
  /** Chave estável derivada do conteúdo (lab + horário + responsável) */
  id: string
  time: string
  period: string
  subject: string
  professor: string
  reservaFeitaPor: string
  isLive: boolean
  isEmBreve: boolean
  isEnded: boolean
  combined: boolean
  alunos: number
  /** Nome de exibição do laboratório (Lab 01) */
  lab?: string
  /** Raw date from API (DD/MM/YYYY) */
  data?: string
  reservation_id?: string | null
  /** Parsed start time in minutes from midnight */
  horario_inicio?: number | null
  /** Parsed end time in minutes from midnight */
  horario_fim?: number | null
}

export interface WeekDayData {
  date: string
  dayName: string
  reservations: Array<{
    tipo?: string
    lab: string
    time: string
    subject: string
    professor: string
    reservaFeitaPor: string
    observacao: string
    /** Data da reserva no formato DD/MM/YYYY para exibição. */
    data?: string
    reservation_id?: string | null
    /** Horário da reserva em minutos (backend), quando declarado. */
    horario_inicio?: number | null
    horario_fim?: number | null
  }>
}

export interface ParsedHorario {
  inicio: number | null
  fim: number | null
}
