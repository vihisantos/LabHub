import { useState, useEffect, useMemo } from 'react'
import { Tablet as TabletIcon, Plus, X, User, Pencil } from 'lucide-react'
import { TimeInput } from '../components/TimeInput'
import { TabletCalendar, type CalendarDay } from '../components/TabletCalendar'
import { CancelReservationModal } from '../components/CancelReservationModal'
import { TabletModal } from '../components/TabletModal'
import { useIsMobile } from '../hooks/useIsMobile'
import { useAuth } from '../../../core/auth/AuthContext'
import { useCanAccessAction } from '../../../core/permissions/usePermissions'
import { useWorkspace } from '../../../core/workspaces/WorkspaceContext'
import { toLocalDateKey } from '../utils/timeUtils'
import {
  fetchTabletReservas,
  fetchAllTabletReservas,
  createTabletReserva,
  createTabletReservas,
  updateTabletReserva,
  deleteTabletReserva,
  checkTabletCapacity,
} from '../services/supabase'
import type { TabletReserva } from '../types'
import { generateTabletRecurrenceDates, getTabletRecurrenceEndDate, type TabletRecurrenceType } from '../utils/tabletRecurrence'

const SALAS_PRESET = [
  'Sala 1', 'Sala 2', 'Sala 3', 'TBL01', 'TBL02', 'Auditório',
  'tutoria 01', 'tutoria 02', 'tutoria 03', 'tutoria 04', 'tutoria 05',
  'tutoria 06', 'tutoria 07', 'tutoria 08', 'tutoria 09', 'tutoria 10',
  'Laboratório de Informática 1', 'Laboratório de Informática 2',
  'Sala 101A', 'Sala 101B', 'Sala 103', 'Sala 104', 'Debriefing 1', 'Debriefing 2',
  'Arena de Observação', 'Estrutura e Função Humana 1', 'Estrutura e Função Humana 2',
]

type TabletFormState = {
  sala: string
  quantidade_tablets: number | ''
  professor: string
  data: string
  inicio: string
  fim: string
  finalidade: string
  reservado_por: string
  recurrence: TabletRecurrenceType
}

const initialForm: TabletFormState = {
  sala: '',
  quantidade_tablets: 1,
  professor: '',
  data: '',
  inicio: '',
  fim: '',
  finalidade: '',
  reservado_por: '',
  recurrence: 'none',
}

function parseTime(timeStr: string): string | null {
  if (!timeStr) return null
  const m = timeStr.match(/^(\d{2})h(\d{2})$/)
  if (!m) return null
  return `${m[1]}:${m[2]}:00`
}

/** ISO (da reserva) → "YYYY-MM-DD" para o input date. */
function isoToDateInput(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** ISO (da reserva) → "HHhMM" para o TimeInput. */
function isoToTimeInput(iso: string): string {
  const d = new Date(iso)
  return `${String(d.getHours()).padStart(2, '0')}h${String(d.getMinutes()).padStart(2, '0')}`
}

/**
 * Verifica se uma reserva de tablet pode ser editada.
 * Regra de negócio: uma reserva pode ser editada enquanto horario_fim não passou.
 *
 * REGRA DEFINITIVA (superadmin × regra temporal): a condição temporal vale para
 * TODOS os perfis, inclusive super admin. A migration 098 promove
 * `horario_fim > now()` a conjunção de topo da policy RLS de UPDATE — tanto no
 * `USING` (linha OLD) quanto no `WITH CHECK` (linha NEW) — de modo que nenhum
 * perfil pode editar uma reserva encerrada. O bypass de `is_super_admin()` é
 * preservado apenas para os privilégios de workspace/RBAC (quais workspaces
 * podem editar), nunca para a janela temporal.
 *
 * O gate do frontend espelha exatamente essa regra (`fim > Date.now()`, mesma
 * semântica de `horario_fim > now()`), escondendo o botão "Editar" após o fim
 * para todos os perfis; o backend/RLS permanece a autoridade final.
 *
 * @param horario_fim - ISO string do horário de fim da reserva
 * @returns true se a reserva pode ser editada (horario_fim ainda não passou)
 */
export function isTabletReservaEditable(horario_fim: string): boolean {
  if (!horario_fim) return false
  const fim = new Date(horario_fim).getTime()
  if (isNaN(fim)) return false
  return fim > Date.now()
}

export function TabletsView() {
  const isMobile = useIsMobile()
  const [reservas, setReservas] = useState<TabletReserva[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState(initialForm)
  const [submitting, setSubmitting] = useState(false)
  const [showSalaDropdown, setShowSalaDropdown] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const [formError, setFormError] = useState('')
  const { user } = useAuth()
  // RBAC 2.0: nova reserva → `reservelab.tablet.reserve`; editar/cancelar →
  // `reservelab.tablet.cancel` (backend 078: UPDATE exige `cancel`; INSERT é
  // só membership — gating com `reserve` no UI é MAIS restritivo que o backend,
  // divergência documentada).
  const { allowed: canReserve } = useCanAccessAction('reservelab.tablet.reserve')
  const { allowed: canCancel } = useCanAccessAction('reservelab.tablet.cancel')
  const { workspace } = useWorkspace()

  const [calYear, setCalYear] = useState(() => new Date().getFullYear())
  const [calMonth, setCalMonth] = useState(() => new Date().getMonth())
  const [selectedDay, setSelectedDay] = useState<string | null>(null)
  const [monthReservas, setMonthReservas] = useState<TabletReserva[]>([])
  const [loadingCalendar, setLoadingCalendar] = useState(false)
  const [canceling, setCanceling] = useState<TabletReserva | null>(null)
  const [cancelingSubmit, setCancelingSubmit] = useState(false)
  const [detailsReserva, setDetailsReserva] = useState<TabletReserva | null>(null)
  // Edição: reserva em edição (null = formulário em modo criação)
  const [editing, setEditing] = useState<TabletReserva | null>(null)

  // Auto-fill reservado_por with logged-in user whenever form opens
  useEffect(() => {
    if (showForm && user?.name) {
      setForm((prev) => ({ ...prev, reservado_por: user.name }))
    }
  }, [showForm, user?.name])

  useEffect(() => {
    let mounted = true
    const load = async () => {
      try {
        // HISTÓRICO COMPLETO (passado + hoje + futuro, sem janela fixa). Antes
        // esta chamada usava `fetchTabletReservas(hoje, undefined)` que cortava
        // em 90 dias e escondia tanto o passado quanto o futuro distante.
        const rows = await fetchAllTabletReservas(workspace?.id, true)
        if (mounted) setReservas(rows)
      } catch {
        // ignore
      } finally {
        if (mounted) setLoading(false)
      }
    }
    const timer = setTimeout(load, 100)
    return () => { mounted = false; clearTimeout(timer) }
    // Re-carrega quando o workspace (campus) muda — antes ficava com o valor antigo
  }, [workspace?.id])

  // Busca reservas do mês exibido no calendário (inclui meses passados)
  useEffect(() => {
    let mounted = true
    const loadMonth = async () => {
      setLoadingCalendar(true)
      try {
        const primeiro = new Date(calYear, calMonth, 1)
        primeiro.setHours(0, 0, 0, 0)
        const ultimo = new Date(calYear, calMonth + 1, 1)
        ultimo.setHours(0, 0, 0, 0)
        const rows = await fetchTabletReservas(primeiro, ultimo, workspace?.id, true)
        if (mounted) setMonthReservas(rows)
      } catch {
        // ignore
      } finally {
        if (mounted) setLoadingCalendar(false)
      }
    }
    loadMonth()
    return () => { mounted = false }
  }, [calYear, calMonth, workspace?.id])

  const hoje = useMemo(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d }, [])
  const amanha = useMemo(() => { const d = new Date(hoje); d.setDate(d.getDate() + 1); return d }, [hoje])

  const calendarDays = useMemo<CalendarDay[]>(() => {
    const firstDay = new Date(calYear, calMonth, 1).getDay()
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate()
    const todayKey = toLocalDateKey(new Date())

    const byDay = new Map<string, TabletReserva[]>()
    monthReservas.forEach((r) => {
      const key = toLocalDateKey(new Date(r.horario_inicio))
      if (!byDay.has(key)) byDay.set(key, [])
      byDay.get(key)!.push(r)
    })

    const days: CalendarDay[] = []
    for (let i = 0; i < firstDay; i++) {
      days.push({ date: '', day: 0, isToday: false, isPast: false, isOther: true, items: [] })
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const date = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
      // Chaves "YYYY-MM-DD" comparam lexicograficamente == cronologicamente.
      // isPast independe de haver reservas: é só o dia anterior a hoje.
      days.push({ date, day: d, isToday: date === todayKey, isPast: date < todayKey, isOther: false, items: byDay.get(date) || [] })
    }
    return days
  }, [calYear, calMonth, monthReservas])

  const selectedDayItems = useMemo(
    () => (selectedDay ? monthReservas.filter((r) => toLocalDateKey(new Date(r.horario_inicio)) === selectedDay) : []),
    [selectedDay, monthReservas]
  )

  function prevMonth() {
    setSelectedDay(null)
    if (calMonth === 0) { setCalMonth(11); setCalYear((y) => y - 1) }
    else setCalMonth((m) => m - 1)
  }

  function nextMonth() {
    setSelectedDay(null)
    if (calMonth === 11) { setCalMonth(0); setCalYear((y) => y + 1) }
    else setCalMonth((m) => m + 1)
  }

  function goToToday() {
    setCalYear(new Date().getFullYear())
    setCalMonth(new Date().getMonth())
    setSelectedDay(toLocalDateKey(new Date()))
  }

  const reservasHoje = reservas.filter((r) => {
    const inicio = new Date(r.horario_inicio)
    const fim = new Date(r.horario_fim)
    return r.status === 'ativa' && inicio >= hoje && inicio < amanha && fim.getTime() > Date.now()
  })

  const reservasArquivadas = reservas
    .filter((r) => r.status !== 'ativa' || new Date(r.horario_fim).getTime() <= Date.now())
    .sort((a, b) => b.horario_inicio.localeCompare(a.horario_inicio))

  const gruposArquivados = useMemo(() => {
    const map: Record<string, TabletReserva[]> = {}
    reservasArquivadas.forEach((r) => {
      const key = toLocalDateKey(new Date(r.horario_inicio))
      if (!map[key]) map[key] = []
      map[key].push(r)
    })
    return Object.entries(map).sort(([a], [b]) => b.localeCompare(a))
  }, [reservasArquivadas])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.sala.trim()) { setFormError('Selecione uma sala'); return }
    if (!form.professor.trim()) { setFormError('Digite o nome do professor'); return }
    if (!form.data) { setFormError('Selecione a data'); return }
    if (!form.inicio) { setFormError('Digite o horário de início'); return }
    if (!form.fim) { setFormError('Digite o horário de fim'); return }

    const inicioTime = parseTime(form.inicio)
    const fimTime = parseTime(form.fim)
    if (!inicioTime) { setFormError('Horário de início inválido (use 07h30)'); return }
    if (!fimTime) { setFormError('Horário de fim inválido (use 09h20)'); return }
    const quantidade = Number(form.quantidade_tablets)
    if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > 50) {
      setFormError('Informe uma quantidade entre 1 e 50 tablets')
      return
    }

    const recurrence = editing ? 'none' : form.recurrence
    let occurrenceDates: string[]
    try {
      occurrenceDates = generateTabletRecurrenceDates(form.data, recurrence)
    } catch {
      setFormError('Data inicial inválida')
      return
    }

    const recurrenceGroupId = recurrence === 'none' ? null : crypto.randomUUID()
    const recurrenceUntil = recurrence === 'none' ? null : getTabletRecurrenceEndDate(form.data)
    const payloads = occurrenceDates.map((date) => {
      const inicioDate = new Date(`${date}T${inicioTime}`)
      const fimDate = new Date(`${date}T${fimTime}`)
      return {
        sala: form.sala.trim(),
        quantidade_tablets: quantidade,
        professor: form.professor.trim(),
        horario_inicio: inicioDate.toISOString(),
        horario_fim: fimDate.toISOString(),
        finalidade: form.finalidade || '',
        reservado_por: form.reservado_por || '',
        status: 'ativa',
        recurrence_group_id: recurrenceGroupId,
        recurrence_type: recurrence === 'none' ? null : recurrence,
        recurrence_until: recurrenceUntil,
      }
    })

    if (payloads.some((item) => new Date(item.horario_fim) <= new Date(item.horario_inicio))) {
      setFormError('O horário de fim precisa ser posterior ao início no mesmo dia')
      return
    }

    setFormError('')
    setSubmitting(true)
    try {
      for (const item of payloads) {
        const capacityError = await checkTabletCapacity({
          inicio: new Date(item.horario_inicio),
          fim: new Date(item.horario_fim),
          quantidade,
          workspaceId: workspace?.id,
          ignoreId: editing?.id,
        })
        if (capacityError) {
          setFormError(`${new Date(item.horario_inicio).toLocaleDateString('pt-BR')}: ${capacityError}`)
          return
        }
      }

      if (editing) {
        const updatePayload = {
          sala: payloads[0].sala,
          quantidade_tablets: payloads[0].quantidade_tablets,
          professor: payloads[0].professor,
          horario_inicio: payloads[0].horario_inicio,
          horario_fim: payloads[0].horario_fim,
          finalidade: payloads[0].finalidade,
          reservado_por: payloads[0].reservado_por,
        }
        await updateTabletReserva(editing.id, updatePayload)
      } else if (payloads.length === 1) {
        await createTabletReserva(payloads[0], workspace?.id)
      } else {
        await createTabletReservas(payloads, workspace?.id)
      }

      setForm(initialForm)
      setFormError('')
      setShowForm(false)
      setEditing(null)
      setReservas(await fetchAllTabletReservas(workspace?.id, true))
      setLoadingCalendar(true)
      const primeiro = new Date(calYear, calMonth, 1); primeiro.setHours(0, 0, 0, 0)
      const ultimo = new Date(calYear, calMonth + 1, 1); ultimo.setHours(0, 0, 0, 0)
      setMonthReservas(await fetchTabletReservas(primeiro, ultimo, workspace?.id, true))
      setLoadingCalendar(false)
    } catch (err) {
      console.error('Erro ao salvar reserva:', err)
      setFormError(err instanceof Error && err.message
        ? `Erro ao salvar reserva: ${err.message}`
        : 'Erro ao salvar reserva. Tente novamente.')
    } finally {
      setSubmitting(false)
    }
  }

  function openCreateModal(date?: string) {
    setEditing(null)
    setForm({ ...initialForm, data: date || selectedDay || '' })
    setFormError('')
    setShowForm(true)
  }

  /** Abre o formulário em modo edição, preenchido com a reserva. */
  function openEditModal(r: TabletReserva) {
    setEditing(r)
    setForm({
      sala: r.sala,
      quantidade_tablets: r.quantidade_tablets,
      professor: r.professor,
      data: isoToDateInput(r.horario_inicio),
      inicio: isoToTimeInput(r.horario_inicio),
      fim: isoToTimeInput(r.horario_fim),
      finalidade: r.finalidade || '',
      reservado_por: r.reservado_por || '',
      recurrence: 'none',
    })
    setFormError('')
    setShowForm(true)
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  /** Fecha o formulário e volta para o modo criação. */
  function closeForm() {
    setShowForm(false)
    setEditing(null)
    setForm(initialForm)
    setFormError('')
  }

  const handleCancel = async (id: string) => {
    setCancelingSubmit(true)
    try {
      await deleteTabletReserva(id)
      const cancelledAt = new Date().toISOString()
      setReservas((prev) => prev.map((r) => r.id === id ? { ...r, status: 'cancelada', cancelled_at: cancelledAt } : r))
      setMonthReservas((prev) => prev.map((r) => r.id === id ? { ...r, status: 'cancelada', cancelled_at: cancelledAt } : r))
      setCanceling(null)
    } catch (err) {
      console.error('Erro ao cancelar reserva:', err)
      setCanceling(null)
    } finally {
      setCancelingSubmit(false)
    }
  }

  const openCancelModal = (reservation: TabletReserva) => setCanceling(reservation)

  const formatTimeDisplay = (iso: string) => {
    const d = new Date(iso)
    return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  }

  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', padding: '4rem', color: 'var(--text-muted)' }}>
        Carregando...
      </div>
    )
  }

  return (
    <div
      style={{
        maxWidth: '80rem',
        margin: '0 auto',
        padding: isMobile ? '6rem 1.5rem 5rem' : '9rem 1.5rem 6rem',
        minHeight: '100vh',
        color: 'var(--text-primary)',
        position: 'relative',
        zIndex: 1,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '2rem', flexWrap: 'wrap', gap: '1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <TabletIcon size={28} style={{ color: 'var(--accent)' }} />
          <div>
            <h2 style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--text-primary)' }}>Reserva de Tablets</h2>
            <p style={{ color: 'var(--text-muted)', fontSize: '1rem' }}>
              {reservasHoje.length} reserva{reservasHoje.length !== 1 ? 's' : ''} hoje
              {reservas.length > reservasHoje.length && (
                <span style={{ color: 'var(--text-muted)' }}> · {reservas.length} no histórico</span>
              )}
            </p>
          </div>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>

          {canReserve && (
            <button
              onClick={() => { if (showForm) closeForm(); else openCreateModal() }}
              style={{
                display: 'flex', alignItems: 'center', gap: '6px',
                padding: '10px 20px', borderRadius: '9999px', border: 'none',
                background: showForm ? '#ef4444' : 'var(--accent)',
                color: '#ffffff', cursor: 'pointer', fontSize: '14px', fontWeight: 600, minHeight: '44px',
              }}
            >
              {showForm ? <X size={16} /> : <Plus size={16} />}
              {showForm ? 'Fechar' : 'Nova reserva'}
            </button>
          )}
        </div>
      </div>

      {showForm && (
        <div role="dialog" aria-modal="true" aria-label={editing ? 'Editar reserva' : 'Nova reserva'} style={{ position: 'fixed', inset: 0, zIndex: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem', background: 'rgba(15, 23, 42, 0.62)', backdropFilter: 'blur(5px)', overflowY: 'auto' }}>
          <form onSubmit={handleSubmit} style={{ background: 'var(--bg-card)', borderRadius: '1.25rem', padding: isMobile ? '1rem' : '1.5rem', border: '1px solid var(--border)', width: '100%', maxWidth: '760px', maxHeight: 'min(90vh, 900px)', overflowY: 'auto', boxShadow: 'var(--shadow-elevated)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem', marginBottom: '1.25rem' }}>
              <div>
                <h3 style={{ fontSize: '1.25rem', fontWeight: 800, color: 'var(--text-primary)' }}>{editing ? 'Editar reserva' : 'Nova reserva de tablets'}</h3>
                <p style={{ marginTop: '0.25rem', color: 'var(--text-muted)', fontSize: '0.85rem' }}>{editing ? 'Atualize os dados desta reserva.' : 'Preencha os dados e confirme a reserva.'}</p>
              </div>
              <button type="button" onClick={closeForm} aria-label="Fechar formulário" style={{ minWidth: '40px', minHeight: '40px', borderRadius: '999px', border: '1px solid var(--border)', background: 'var(--bg-input)', color: 'var(--text-primary)', cursor: 'pointer' }}><X size={18} /></button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: '1rem' }}>
              <FormField label="Sala">
                <input
                  type="text"
                  placeholder="Digite ou selecione uma sala"
                  value={form.sala}
                  onChange={(e) => { setForm((f) => ({ ...f, sala: e.target.value })); setShowSalaDropdown(true) }}
                  onFocus={() => setShowSalaDropdown(true)}
                  onBlur={() => setTimeout(() => setShowSalaDropdown(false), 200)}
                  style={inputStyle}
                />
                {showSalaDropdown && (
                  <div style={dropdownStyle}>
                    {SALAS_PRESET.filter((s) => s.toLowerCase().includes(form.sala.toLowerCase())).map((sala) => (
                      <button
                        key={sala}
                        type="button"
                        onMouseDown={() => { setForm((f) => ({ ...f, sala })); setShowSalaDropdown(false) }}
                        style={{ width: '100%', padding: '10px 12px', border: 'none', background: 'transparent', cursor: 'pointer', textAlign: 'left', fontSize: '14px', color: 'var(--text-primary)' }}
                      >
                        {sala}
                      </button>
                    ))}
                  </div>
                )}
              </FormField>

              <FormField label="Quantidade de tablets">
                <input
                  type="number" min="1" max="50" inputMode="numeric"
                  value={form.quantidade_tablets}
                  onChange={(e) => setForm((f) => ({ ...f, quantidade_tablets: e.target.value === '' ? '' : Number(e.target.value) }))}
                  style={inputStyle}
                />
              </FormField>

              <FormField label="Professor">
                <input
                  type="text" placeholder="Nome do professor"
                  value={form.professor}
                  onChange={(e) => setForm((f) => ({ ...f, professor: e.target.value }))}
                  style={inputStyle}
                />
              </FormField>

              <div style={{ position: 'relative' }}>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '4px' }}>Reservado por</label>
                <div style={{
                  display: 'flex', alignItems: 'center', gap: '6px',
                  width: '100%', padding: '10px 12px', borderRadius: '8px',
                  border: '1px solid var(--border)', background: 'var(--bg-input)', fontSize: '14px',
                  color: 'var(--text-primary)', boxSizing: 'border-box', opacity: 0.7,
                }}>
                  <User size={14} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                  <span>{form.reservado_por || <span style={{ color: 'var(--text-muted)' }}>Você (logado)</span>}</span>
                </div>
              </div>

              <FormField label="Data">
                <input
                  type="date"
                  value={form.data}
                  onChange={(e) => setForm((f) => ({ ...f, data: e.target.value }))}
                  style={inputStyle}
                />
              </FormField>

              <TimeInput
                label="Horário início"
                placeholder="07h30"
                value={form.inicio}
                onChange={(v) => setForm((f) => ({ ...f, inicio: v }))}
              />

              <TimeInput
                label="Horário fim"
                placeholder="09h20"
                value={form.fim}
                onChange={(v) => setForm((f) => ({ ...f, fim: v }))}
              />

              {!editing && (
                <FormField label="Repetição" style={{ gridColumn: isMobile ? '1' : '1 / -1' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'repeat(3, 1fr)', gap: '0.5rem' }}>
                    {([
                      { value: 'none', title: 'Não repetir', detail: 'Reserva única' },
                      { value: 'weekly', title: 'Toda semana', detail: 'Recorrente · semestre' },
                      { value: 'monthly', title: 'Todo mês', detail: 'Recorrente · semestre' },
                    ] as const).map((option) => (
                      <button key={option.value} type="button" onClick={() => setForm((f) => ({ ...f, recurrence: option.value }))} aria-pressed={form.recurrence === option.value} style={{ textAlign: 'left', padding: '0.75rem', borderRadius: '0.75rem', border: form.recurrence === option.value ? '2px solid var(--accent)' : '1px solid var(--border)', background: form.recurrence === option.value ? 'var(--accent-soft)' : 'var(--bg-input)', color: 'var(--text-primary)', cursor: 'pointer' }}>
                        <span style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700 }}>{option.title}</span>
                        <span style={{ display: 'block', marginTop: '0.2rem', fontSize: '0.72rem', color: 'var(--text-muted)' }}>{option.detail}</span>
                      </button>
                    ))}
                  </div>
                  {form.recurrence !== 'none' && <p style={{ marginTop: '0.5rem', fontSize: '0.75rem', color: 'var(--text-muted)' }}>As ocorrências serão criadas individualmente pelos próximos 6 meses. Datas mensais inexistentes, como 31 de fevereiro, serão ignoradas.</p>}
                </FormField>
              )}

              <FormField label="Finalidade (opcional)" style={{ gridColumn: isMobile ? '1' : '1 / -1' }}>
                <input
                  type="text" placeholder="Ex: Prova, Aula prática..."
                  value={form.finalidade}
                  onChange={(e) => setForm((f) => ({ ...f, finalidade: e.target.value }))}
                  style={inputStyle}
                />
              </FormField>
            </div>

            {formError && (
              <p style={{ marginTop: '1rem', color: '#ef4444', fontSize: '0.85rem', fontWeight: 500 }}>
                {formError}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              style={{
                marginTop: '1rem', padding: '12px 24px', borderRadius: '9999px', border: 'none',
                background: 'linear-gradient(135deg, var(--accent), color-mix(in srgb, var(--accent) 55%, #7c3aed))', color: '#ffffff',
                fontSize: '14px', fontWeight: 600, cursor: submitting ? 'not-allowed' : 'pointer',
                opacity: submitting ? 0.6 : 1,
              }}
            >
              {submitting ? 'Salvando...' : editing ? 'Salvar Alterações' : 'Criar Reserva'}
            </button>
            </form>
        </div>
      )}

      <div className="mb-6">
        <TabletCalendar
          calYear={calYear}
          calMonth={calMonth}
          selectedDay={selectedDay}
          calendarDays={calendarDays}
          onPrevMonth={prevMonth}
          onNextMonth={nextMonth}
          onToday={goToToday}
          onSelectDay={setSelectedDay}
          onCreateReservation={canReserve ? openCreateModal : undefined}
          selectedDayItems={selectedDayItems}
          loadingCalendar={loadingCalendar}
          formatTime={formatTimeDisplay}
          onSelectReservation={setDetailsReserva}
        />
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
        {reservasHoje.map((r) => (
          <ReservationRow key={r.id} reservation={r} onCancel={() => openCancelModal(r)} onEdit={() => openEditModal(r)} formatTime={formatTimeDisplay} canCancel={canCancel && isTabletReservaEditable(r.horario_fim)} canEdit={canCancel} />
        ))}
        {reservas.length === 0 && (
          <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-secondary)' }}>
            <TabletIcon size={40} style={{ opacity: 0.3, marginBottom: '1rem' }} />
            <p>Nenhuma reserva encontrada. Clique em um dia do calendário para começar.</p>
          </div>
        )}
        {reservas.length > 0 && reservasHoje.length === 0 && (
          <div style={{ textAlign: 'center', padding: '1.5rem', color: 'var(--text-secondary)' }}>
            <p>Nenhuma reserva ativa hoje.</p>
          </div>
        )}
        <section style={{ border: '1px solid var(--border)', borderRadius: '1rem', overflow: 'hidden', background: 'var(--bg-card)' }}>
          <button type="button" onClick={() => setShowArchived((open) => !open)} aria-expanded={showArchived} style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', padding: '1rem 1.25rem', border: 'none', background: 'transparent', color: 'var(--text-primary)', cursor: 'pointer', textAlign: 'left' }}>
            <span>
              <strong style={{ display: 'block', fontSize: '0.95rem' }}>Arquivadas</strong>
              <span style={{ display: 'block', marginTop: '0.2rem', fontSize: '0.75rem', color: 'var(--text-muted)' }}>Reservas encerradas e canceladas · histórico preservado</span>
            </span>
            <span style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', fontSize: '0.85rem', color: 'var(--text-muted)' }}>{reservasArquivadas.length}<span aria-hidden="true">{showArchived ? '−' : '+'}</span></span>
          </button>
          {showArchived && (
            <div style={{ borderTop: '1px solid var(--border)', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
              {gruposArquivados.length === 0 ? (
                <p style={{ textAlign: 'center', padding: '1rem', color: 'var(--text-muted)', fontSize: '0.85rem' }}>Nenhuma reserva arquivada.</p>
              ) : gruposArquivados.map(([key, items]) => (
                <div key={key}>
                  <h3 style={{ fontSize: '1.1rem', fontWeight: 800, color: 'var(--text-primary)', marginBottom: '0.75rem', textTransform: 'capitalize' }}>
                    {(() => { const [year, month, day] = key.split('-').map(Number); return new Date(year, month - 1, day).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }) })()}
                  </h3>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                    {items.map((r) => (
                      <ReservationRow key={r.id} reservation={r} onCancel={() => openCancelModal(r)} onEdit={() => openEditModal(r)} formatTime={formatTimeDisplay} canCancel={canCancel && r.status === 'ativa' && isTabletReservaEditable(r.horario_fim)} canEdit={canCancel} />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {detailsReserva && (
        <TabletModal reservation={detailsReserva} onClose={() => setDetailsReserva(null)} onEdit={canCancel ? openEditModal : undefined} />
      )}

      {canceling && (
        <CancelReservationModal
          reservation={canceling}
          loading={cancelingSubmit}
          onClose={() => setCanceling(null)}
          onConfirm={() => handleCancel(canceling.id)}
        />
      )}
    </div>
  )
}

function FormField({ label, children, style: containerStyle }: { label: string; children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <div style={{ position: 'relative', ...containerStyle }}>
      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '4px' }}>{label}</label>
      {children}
    </div>
  )
}

const inputStyle: React.CSSProperties = {
  width: '100%', padding: '10px 12px', borderRadius: '8px',
  border: '1px solid var(--border)', background: 'var(--bg-card)', fontSize: '14px',
  outline: 'none', boxSizing: 'border-box',
}

const dropdownStyle: React.CSSProperties = {
  position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 10,
  background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: '8px',
  marginTop: '4px', maxHeight: '200px', overflowY: 'auto',
  boxShadow: 'var(--shadow-elevated)',
}

function ReservationRow({
  reservation,
  onCancel,
  onEdit,
  formatTime,
  canCancel,
  canEdit,
}: {
  reservation: TabletReserva
  onCancel: (id: string) => void
  onEdit: (r: TabletReserva) => void
  formatTime: (iso: string) => string
  canCancel: boolean
  canEdit: boolean
}) {
  const isEditable = canEdit && reservation.status === 'ativa' && isTabletReservaEditable(reservation.horario_fim)

  return (
    <div
      data-testid="reservation-row"
      style={{
        padding: '1rem', borderRadius: '1rem',
        background: 'color-mix(in srgb, var(--bg-card) 75%, transparent)', backdropFilter: 'blur(12px)',
        border: '1px solid var(--border)',
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        flexWrap: 'wrap', gap: '0.75rem',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
        <div style={{
          width: '40px', height: '40px', borderRadius: '0.75rem',
          background: 'var(--accent-soft)', display: 'flex',
          alignItems: 'center', justifyContent: 'center', flexShrink: 0,
        }}>
          <TabletIcon size={18} color="var(--accent)" />
        </div>
        <div style={{ minWidth: 0 }}>
          <p style={{ fontSize: '0.95rem', fontWeight: 600, color: 'var(--text-primary)' }}>{reservation.sala}</p>
          <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
            {formatTime(reservation.horario_inicio)} — {formatTime(reservation.horario_fim)}
            <span style={{ marginLeft: '8px' }}>{new Date(reservation.horario_inicio).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' })}</span>
          </p>
          <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{reservation.professor}</p>
          {reservation.status !== 'ativa' && <p style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '2px' }}>Cancelada</p>}
          {reservation.status === 'ativa' && new Date(reservation.horario_fim).getTime() <= Date.now() && <p style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '2px' }}>Arquivada</p>}
          {reservation.recurrence_type && <p style={{ fontSize: '0.7rem', color: 'var(--accent)', marginTop: '2px' }}>Recorrente · {reservation.recurrence_type === 'weekly' ? 'semanal' : 'mensal'} · semestre</p>}
          <p style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '2px' }}>
            <User size={10} style={{ display: 'inline', marginRight: '3px', verticalAlign: 'middle' }} />
            {reservation.reservado_por}
          </p>
        </div>
      </div>
      <div style={{ display: 'flex', gap: '8px', flexShrink: 0 }}>
        {isEditable && (
          <button
            onClick={() => onEdit(reservation)}
            title="Editar reserva"
            style={{
              display: 'flex', alignItems: 'center', gap: '6px',
              padding: '8px 16px', borderRadius: '9999px', border: '1px solid var(--accent-ring)',
              background: 'var(--accent-soft)', color: 'var(--accent)', cursor: 'pointer',
              fontSize: '12px', fontWeight: 600, whiteSpace: 'nowrap', minHeight: '36px',
            }}
          >
            <Pencil size={12} />
            Editar
          </button>
        )}
        {canCancel && (
          <button
            onClick={() => onCancel(reservation.id)}
            style={{
              padding: '8px 16px', borderRadius: '9999px', border: '1px solid rgba(239,68,68,0.35)',
              background: 'rgba(239,68,68,0.08)', color: '#ef4444', cursor: 'pointer',
              fontSize: '12px', fontWeight: 600, whiteSpace: 'nowrap', minHeight: '36px',
            }}
          >
            Cancelar
          </button>
        )}
      </div>
    </div>
  )
}
