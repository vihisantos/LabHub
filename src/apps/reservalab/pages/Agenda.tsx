import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useIsMobile } from '../hooks/useIsMobile'
import {
  ArrowLeft, ArrowRight, CalendarDays, Check,
  Info, Plus, Users, X,
} from 'lucide-react'
import { useWorkspace } from '../../../core/workspaces/WorkspaceContext'
import { useAuth } from '../../../core/auth/AuthContext'
import { membershipService } from '../../../core/memberships/service'
import { defaultDb } from '../../../lib/supabase'
import { fetchLabReservations, fetchLabReservationAudit, createLabReservation, updateLabReservation, cancelLabReservation, decideLabReservation, createLabReservationSeries, fetchLabReservationBlocks, createLabReservationBlock, cancelLabReservationBlock, createLabWaitlistEntry, fetchLabWaitlistEntries, cancelLabWaitlistEntry, fetchLabReservationPublicRequests, decideLabReservationPublicRequest, fetchLabReservationBlockAudit, type LabReservationPublicRequest, type LabReservation, type LabReservationBlock, type LabReservationInput, type LabReservationWaitlistInput, type LabReservationWaitlistEntry, type LabReservationBlockAudit, type LabReservationAudit, type LabId } from '../services/labReservations'
import { addDays, dateInputValue, formatDate, formatHour, getAgendaWeek, HOUR_END, HOUR_START, getDefaultAgendaSlot, getWorkspaceLabIds, isPastAgendaSlot, layoutOverlappingAgendaEvents, startOfWeek, suggestAvailableSlots } from '../utils/agendaCalendar'

function parseAgendaDate(value: string | null): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const [year, month, day] = value.split('-').map(Number)
  const parsed = new Date(year, month - 1, day)
  return dateInputValue(parsed) === value ? parsed : null
}

type AgendaEvent = {
  id: string
  date: Date
  start: number
  duration: number
  title: string
  professor: string
  labs: LabId[]
  students: number | null
  finalidade: string
  observations: string
  reservation: LabReservation
}

const HOUR_HEIGHT = 68
const AUDIT_FIELD_LABELS: Record<string, string> = {
  professor: 'Professor', assunto: 'Assunto', finalidade: 'Finalidade',
  observacoes: 'Observações', alunos: 'Alunos', data: 'Data',
  horario_inicio: 'Horário inicial', horario_fim: 'Horário final',
  labs: 'Laboratórios', status: 'Status',
}
const fieldStyle = {
  width: '100%',
  minHeight: 42,
  border: '1px solid var(--border)',
  borderRadius: 10,
  padding: '10px 12px',
  color: 'var(--text-primary)',
  background: 'var(--bg-input)',
  font: 'inherit',
  fontSize: 13,
  outlineColor: 'var(--accent)',
} as const


export function AgendaView() {
  const location = useLocation()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const linkedDate = parseAgendaDate(searchParams.get('date'))
  const homeShortcutHandled = useRef(false)
  const { workspace } = useWorkspace()
  const { user } = useAuth()
  const [reservations, setReservations] = useState<AgendaEvent[]>([])
  const [historicalReservations, setHistoricalReservations] = useState<LabReservation[]>([])
  const [focusedReservationId, setFocusedReservationId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [canReserve, setCanReserve] = useState(false)
  const [canManage, setCanManage] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [hoveredReservationId, setHoveredReservationId] = useState<string | null>(null)
  const [selectedReservation, setSelectedReservation] = useState<AgendaEvent | null>(null)
  const [auditByReservation, setAuditByReservation] = useState<Record<string, LabReservationAudit[]>>({})
  const [auditLoading, setAuditLoading] = useState<Record<string, boolean>>({})
  const [week, setWeek] = useState(() => startOfWeek(linkedDate || new Date()))
  const [monthCursor, setMonthCursor] = useState(() => new Date((linkedDate || new Date()).getFullYear(), (linkedDate || new Date()).getMonth(), 1))
  const [waitlistOpen, setWaitlistOpen] = useState(false)
  const [visibleLabs, setVisibleLabs] = useState<LabId[]>(['LAB01', 'LAB02'])
  const [formOpen, setFormOpen] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [form, setForm] = useState({
    professor: '',
    subject: '',
    description: '',
    date: dateInputValue(new Date()),
    start: '08:00',
    end: '10:00',
    students: '',
    observations: '',
  })
  const [selectedLabs, setSelectedLabs] = useState<LabId[]>(['LAB01'])
  const [suggestedSlots, setSuggestedSlots] = useState<Array<{ start: string; end: string }>>([])
  const [suggestingSlots, setSuggestingSlots] = useState(false)
  const [recurrenceFrequency, setRecurrenceFrequency] = useState<'none' | 'weekly' | 'biweekly'>('none')
  const [recurrenceUntil, setRecurrenceUntil] = useState('')
  const [maintenanceBlocks, setMaintenanceBlocks] = useState<LabReservationBlock[]>([])
  const [maintenanceAudit, setMaintenanceAudit] = useState<LabReservationBlockAudit[]>([])
  const [waitlistEntries, setWaitlistEntries] = useState<LabReservationWaitlistEntry[]>([])
  const [publicRequests, setPublicRequests] = useState<LabReservationPublicRequest[]>([])
  const [waitlistPayload, setWaitlistPayload] = useState<LabReservationWaitlistInput | null>(null)
  const [maintenanceOpen, setMaintenanceOpen] = useState(false)
  const [maintenanceSaving, setMaintenanceSaving] = useState(false)
  const [draggingReservationId, setDraggingReservationId] = useState<string | null>(null)
  const [resizeState, setResizeState] = useState<{ id: string; startY: number; previewDuration: number } | null>(null)
  const [maintenanceForm, setMaintenanceForm] = useState({
    starts_on: dateInputValue(new Date()), ends_on: dateInputValue(new Date()), repeat_until: '',
    repeat_days: [] as number[], horario_inicio: '07:00', horario_fim: '20:00',
    labs: ['LAB01'] as LabId[], reason: '',
  })
  const [mobileDayIndex, setMobileDayIndex] = useState(() => linkedDate ? (linkedDate.getDay() + 6) % 7 : (new Date().getDay() + 6) % 7)
  const [highlightedReservationId, setHighlightedReservationId] = useState<string | null>(() => searchParams.get('reservationId'))
  const isMobile = useIsMobile()

  const labCount = Math.max(1, Math.min(20, Math.trunc(workspace?.lab_count ?? 2)))
  const availableLabs = useMemo<LabId[]>(() => getWorkspaceLabIds(labCount), [labCount])
  const labLabel = (lab: LabId) => `Laboratório ${Number(lab.slice(3))}`
  const days = useMemo(() => getAgendaWeek(week), [week])
  const monthDays = useMemo(() => {
    const first = new Date(monthCursor.getFullYear(), monthCursor.getMonth(), 1)
    const gridStart = startOfWeek(first)
    return Array.from({ length: 42 }, (_, index) => addDays(gridStart, index))
  }, [monthCursor])
  const monthLabel = formatDate(monthCursor, { month: 'long', year: 'numeric' })
  const agendaDays = isMobile ? [days[mobileDayIndex]] : days

  useEffect(() => {
    if (searchParams.get('queue') !== '1' || !canManage) return
    setWaitlistOpen(true)
    window.requestAnimationFrame(() => {
      const target = document.getElementById('reservelab-pending-requests') || document.getElementById('reservelab-request-queue')
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }, [searchParams, canManage])

  const hasRequestConflict = (date: string, start: string, end: string, labs: string[], excludeId?: string) => {
    const toMinutes = (value: string) => {
      const [hours, minutes] = value.slice(0, 5).split(':').map(Number)
      return hours * 60 + minutes
    }
    const startMinute = toMinutes(start)
    const endMinute = toMinutes(end)
    const reservationConflict = reservations.some((event) =>
      event.reservation.id !== excludeId
      && event.reservation.status === 'ativa'
      && dateInputValue(event.date) === date
      && event.labs.some((lab) => labs.includes(lab))
      && startMinute < event.start + event.duration
      && endMinute > event.start,
    )
    const targetDate = new Date(date + 'T12:00:00')
    const weekday = targetDate.getDay()
    const blockConflict = maintenanceBlocks.some((block) => {
      const inRange = date >= block.starts_on && date <= block.ends_on
      const repeats = !!block.repeat_until
        && date >= block.starts_on && date <= block.repeat_until
        && block.repeat_days.includes(weekday)
      const blockStart = toMinutes(block.horario_inicio)
      const blockEnd = toMinutes(block.horario_fim)
      return (inRange || repeats)
        && block.labs.some((lab) => labs.includes(lab))
        && startMinute < blockEnd && endMinute > blockStart
    })
    return reservationConflict || blockConflict
  }

  const events = useMemo(() => reservations.filter((event) => event.labs.some((lab) => visibleLabs.includes(lab))), [reservations, visibleLabs])

  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const reservationId = params.get('reservationId')
    const date = params.get('date')
    if (!reservationId) return
    setFocusedReservationId(reservationId)
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      const [year, month, day] = date.split('-').map(Number)
      const targetDate = new Date(year, month - 1, day)
      if (!Number.isNaN(targetDate.getTime()) && dateInputValue(targetDate) === date) {
        setWeek(startOfWeek(targetDate))
        setMobileDayIndex((targetDate.getDay() + 6) % 7)
      }
    }
  }, [location.search])

  useEffect(() => {
    if (!focusedReservationId || loading) return
    const target = document.getElementById(`lab-reservation-${focusedReservationId}`)
    if (!target) return
    target.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setFocusedReservationId(null)
  }, [focusedReservationId, loading, reservations])

  useEffect(() => {
    setVisibleLabs(availableLabs)
    setSelectedLabs((current) => {
      const valid = current.filter((lab) => availableLabs.includes(lab))
      return valid.length ? valid : [availableLabs[0]]
    })
  }, [workspace?.id, availableLabs])

  const weekLabel = `${formatDate(week, { day: '2-digit', month: 'short' })} – ${formatDate(addDays(week, 6), { day: '2-digit', month: 'short', year: 'numeric' })}`
  useEffect(() => { setMonthCursor(new Date(week.getFullYear(), week.getMonth(), 1)) }, [week])
  const activeWorkspace = workspace?.name || workspace?.slug || 'Workspace ativo'


  useEffect(() => {
    let active = true
    if (!workspace?.id) {
      setReservations([])
      setHistoricalReservations([])
      setLoading(false)
      setLoadError('Selecione uma unidade para consultar a agenda.')
      return
    }

    const workspaceId = workspace.id
    const fromDate = dateInputValue(week)
    const toDate = dateInputValue(addDays(week, 6))
    const toEvent = (row: LabReservation) => {
      const [year, month, day] = row.data.slice(0, 10).split('-').map(Number)
      const [sh, sm] = row.horario_inicio.slice(0, 5).split(':').map(Number)
      const [eh, em] = row.horario_fim.slice(0, 5).split(':').map(Number)
      const startHour = sh + sm / 60
      const endHour = eh + em / 60
      return {
        id: row.id, date: new Date(year, month - 1, day), start: startHour,
        duration: endHour - startHour, title: row.assunto, professor: row.professor,
        labs: row.labs, students: row.alunos, finalidade: row.finalidade,
        observations: row.observacoes, reservation: row,
      }
    }

    setLoading(true)
    setLoadError('')
    let initialLoaded = false
    const buffered = new Map<string, LabReservation | null>()
    const applyRow = (row: LabReservation | null, id: string) => {
      const insideWeek = !!row && row.data >= fromDate && row.data <= toDate
      setReservations((current) => {
        const withoutChanged = current.filter((item) => item.id !== id)
        if (!insideWeek || !row || !['ativa', 'pendente'].includes(row.status)) return withoutChanged
        return [...withoutChanged, toEvent(row)]
      })
      setHistoricalReservations((current) => {
        const withoutChanged = current.filter((item) => item.id !== id)
        if (!insideWeek || !row || !['rejeitada', 'cancelada', 'concluida'].includes(row.status)) return withoutChanged
        return [...withoutChanged, row].sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      })
    }

    const db = defaultDb
    if (!db) {
      setLoading(false)
      setLoadError('Supabase não configurado para o Realtime do ReservaLab.')
      return
    }

    let syncInFlight = false
    let syncRequested = false
    const syncReservations = async () => {
      if (syncInFlight) {
        syncRequested = true
        return
      }
      syncInFlight = true
      try {
        do {
          syncRequested = false
          initialLoaded = false
          const rows = await fetchLabReservations(workspaceId, fromDate, toDate)
          if (!active) return
          setLoadError('')
          setReservations(rows
            .filter((row) => row.status === 'ativa' || row.status === 'pendente')
            .map(toEvent))
          setHistoricalReservations(rows
            .filter((row) => ['rejeitada', 'cancelada', 'concluida'].includes(row.status))
            .sort((a, b) => b.updated_at.localeCompare(a.updated_at)))
          initialLoaded = true
          buffered.forEach((row, id) => applyRow(row, id))
          buffered.clear()
        } while (syncRequested && active)
      } catch (error) {
        console.error('Erro ao carregar agenda de laboratórios:', error)
        const dbError = error && typeof error === 'object'
          ? error as { code?: unknown; message?: unknown; details?: unknown; hint?: unknown }
          : null
        const diagnostic = [
          typeof dbError?.code === 'string' ? dbError.code : null,
          typeof dbError?.message === 'string' ? dbError.message : error instanceof Error ? error.message : null,
          typeof dbError?.details === 'string' ? dbError.details : null,
          typeof dbError?.hint === 'string' ? dbError.hint : null,
        ].filter(Boolean).join(' · ').slice(0, 240)
        if (active) setLoadError(
          diagnostic
            ? `Não foi possível carregar as reservas desta unidade. Diagnóstico: ${diagnostic}`
            : 'Não foi possível carregar as reservas desta unidade. Verifique conexão e permissões.',
        )
      } finally {
        syncInFlight = false
        if (active) setLoading(false)
        if (syncRequested && active) void syncReservations()
      }
    }

    const channel = db
      .channel(`lab-reservations:${workspaceId}`)
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'lab_reservations',
        filter: `workspace_id=eq.${workspaceId}`,
      }, (payload) => {
        if (!active) return
        const next = payload.new as LabReservation | undefined
        const previous = payload.old as Partial<LabReservation> | undefined
        const changedId = String(next?.id || previous?.id || '')
        if (!changedId) return
        if (!initialLoaded) {
          buffered.set(changedId, next || null)
          return
        }
        applyRow(next || null, changedId)
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') void syncReservations()
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.error('Realtime do ReservaLab indisponível:', status)
          if (active) {
            initialLoaded = false
            setLoadError('Conexão em tempo real perdida. A agenda precisa ser reconectada para sincronizar.')
          }
        }
      })

    return () => {
      active = false
      void db.removeChannel(channel)
    }
  }, [workspace?.id, week])

  useEffect(() => {
    if (!workspace?.id) {
      setWaitlistEntries([])
      setPublicRequests([])
      return
    }
    if (!waitlistOpen) return
    let active = true
    let loaded = false
    let hasSubscribed = false
    const buffered = new Map<string, LabReservationWaitlistEntry | null>()
    const apply = (row: LabReservationWaitlistEntry | null, id: string) => {
      setWaitlistEntries((current) => {
        const withoutChanged = current.filter((item) => item.id !== id)
        return row ? [row, ...withoutChanged] : withoutChanged
      })
    }
    const sync = async () => {
      try {
        const [rows, requests] = await Promise.all([
          fetchLabWaitlistEntries(workspace.id),
          canManage ? fetchLabReservationPublicRequests(workspace.id) : Promise.resolve([]),
        ])
        if (!active) return
        setWaitlistEntries(rows)
        setPublicRequests(requests)
        loaded = true
        buffered.forEach((row, id) => apply(row, id))
        buffered.clear()
      } catch (error) {
        console.error('Erro ao carregar lista de espera:', error)
      }
    }
    const db = defaultDb
    const channel = db
      ? db.channel(`lab-waitlist:${workspace.id}`)
          .on('postgres_changes', {
            event: '*', schema: 'public', table: 'lab_reservation_waitlist',
            filter: `workspace_id=eq.${workspace.id}`,
          }, (payload) => {
            if (!active) return
            const next = payload.new as LabReservationWaitlistEntry | undefined
            const previous = payload.old as Partial<LabReservationWaitlistEntry> | undefined
            const id = String(next?.id || previous?.id || '')
            if (!id) return
            if (!loaded) buffered.set(id, next || null)
            else apply(next || null, id)
          })
          .on('postgres_changes', {
            event: '*', schema: 'public', table: 'lab_reservation_requests',
            filter: `workspace_id=eq.${workspace.id}`,
          }, (payload) => {
            if (!active || !canManage) return
            const next = payload.new as LabReservationPublicRequest | undefined
            const previous = payload.old as Partial<LabReservationPublicRequest> | undefined
            const id = String(next?.id || previous?.id || '')
            if (!id) return
            setPublicRequests((current) => {
              const remaining = current.filter((item) => item.id !== id)
              return next?.status === 'pendente' ? [...remaining, next] : remaining
            })
          })
          .subscribe((status) => {
            if (status === 'SUBSCRIBED') {
              if (hasSubscribed && loaded) void sync()
              hasSubscribed = true
            }
          })
      : null
    void sync()
    return () => {
      active = false
      if (channel && db) void db.removeChannel(channel)
    }
  }, [workspace?.id, waitlistOpen, canManage])

  useEffect(() => {
    if (!workspace?.id) {
      setMaintenanceAudit([])
      return
    }
    if (!maintenanceOpen || !canManage) return
    let active = true
    fetchLabReservationBlockAudit(workspace.id)
      .then((rows) => { if (active) setMaintenanceAudit(rows) })
      .catch((error) => console.error('Erro ao carregar auditoria de manutenção:', error))
    return () => { active = false }
  }, [maintenanceOpen, workspace?.id, canManage])

  useEffect(() => {
    if (!workspace?.id) {
      setMaintenanceBlocks([])
      return
    }
    let active = true
    let loaded = false
    const buffered = new Map<string, LabReservationBlock | null>()
    const fromDate = dateInputValue(week)
    const toDate = dateInputValue(addDays(week, 6))
    const applyBlock = (row: LabReservationBlock | null, id: string) => {
      setMaintenanceBlocks((current) => {
        const withoutChanged = current.filter((item) => item.id !== id)
        if (!row || row.status !== 'ativa') return withoutChanged
        return [...withoutChanged, row]
      })
    }
    const syncBlocks = async () => {
      try {
        const rows = await fetchLabReservationBlocks(workspace.id, fromDate, toDate)
        if (!active) return
        setMaintenanceBlocks(rows)
        loaded = true
        buffered.forEach((row, id) => applyBlock(row, id))
        buffered.clear()
      } catch (error) {
        console.error('Erro ao carregar bloqueios de manutenção:', error)
      }
    }
    const db = defaultDb
    const channel = db
      ? db.channel(`lab-reservation-blocks:${workspace.id}`)
          .on('postgres_changes', {
            event: '*', schema: 'public', table: 'lab_reservation_blocks',
            filter: `workspace_id=eq.${workspace.id}`,
          }, (payload) => {
            if (!active) return
            const next = payload.new as LabReservationBlock | undefined
            const previous = payload.old as Partial<LabReservationBlock> | undefined
            const id = String(next?.id || previous?.id || '')
            if (!id) return
            if (!loaded) buffered.set(id, next || null)
            else applyBlock(next || null, id)
          })
          .subscribe((status) => {
            if (status === 'SUBSCRIBED' && loaded) void syncBlocks()
          })
      : null
    void syncBlocks()
    return () => {
      active = false
      if (channel && db) void db.removeChannel(channel)
    }
  }, [workspace?.id, week])

  useEffect(() => {
    let active = true
    if (!user || !workspace?.id) {
      setCanReserve(false)
      setCanManage(false)
      return
    }
    Promise.all([
      membershipService.can(user, 'reservelab.lab.reserve', workspace.id),
      membershipService.can(user, 'reservelab.lab.manage', workspace.id),
    ]).then(([reserve, manage]) => {
      if (active) {
        setCanReserve(reserve || manage)
        setCanManage(manage)
      }
    }).catch(() => {
      if (active) { setCanReserve(false); setCanManage(false) }
    })
    return () => { active = false }
  }, [user, workspace?.id])

  const openForm = () => {
    setWaitlistPayload(null)
    setEditingId(null)
    setForm({ professor: '', subject: '', description: '', ...getDefaultAgendaSlot(), students: '', observations: '' })
    setSelectedLabs([availableLabs[0]])
    setSuggestedSlots([])
    setRecurrenceFrequency('none')
    setRecurrenceUntil('')
    setFeedback('')
    setFormOpen(true)
  }

  useEffect(() => {
    const nextDate = parseAgendaDate(searchParams.get('date'))
    if (nextDate) {
      setWeek((current) => dateInputValue(startOfWeek(current)) === dateInputValue(startOfWeek(nextDate))
        ? current
        : startOfWeek(nextDate))
      setMobileDayIndex((nextDate.getDay() + 6) % 7)
    }
    setHighlightedReservationId(searchParams.get('reservationId'))
  }, [searchParams])

  useEffect(() => {
    if (!highlightedReservationId) return
    const target = document.getElementById(`lab-reservation-${highlightedReservationId}`)
    target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [highlightedReservationId, reservations, isMobile])

  useEffect(() => {
    if (!location.state?.openReservationForm) {
      homeShortcutHandled.current = false
      return
    }
    if ((!canReserve && !canManage) || homeShortcutHandled.current) return
    homeShortcutHandled.current = true
    openForm()
    navigate(location.pathname, { replace: true, state: null })
  }, [location.key, location.pathname, location.state, canReserve, canManage, navigate, openForm])

  // Técnicos apenas solicitam; somente Apoio Acadêmico/NSA e ADM administram reservas.
  const canEditReservation = (_item: AgendaEvent) => canManage

  const openEdit = (item: AgendaEvent) => {
    if (!canEditReservation(item)) return
    setWaitlistPayload(null)
    const r = item.reservation
    setEditingId(r.id)
    setForm({
      professor: r.professor, subject: r.assunto, description: r.finalidade,
      date: r.data.slice(0, 10), start: r.horario_inicio.slice(0, 5),
      end: r.horario_fim.slice(0, 5), students: r.alunos == null ? '' : String(r.alunos),
      observations: r.observacoes || '',
    })
    setSelectedLabs([...r.labs])
    setSuggestedSlots([])
    setRecurrenceFrequency('none')
    setRecurrenceUntil('')
    setFeedback('')
    setFormOpen(true)
  }

  const reloadReservations = async () => {
    if (!workspace?.id) return
    const rows = await fetchLabReservations(workspace.id, dateInputValue(week), dateInputValue(addDays(week, 6)))
    setLoadError('')
    setHistoricalReservations(rows
      .filter((row) => ['rejeitada', 'cancelada', 'concluida'].includes(row.status))
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at)))
    setReservations(rows.filter((row) => row.status === 'ativa' || row.status === 'pendente').map((row) => {
      const [year, month, day] = row.data.slice(0, 10).split('-').map(Number)
      const [sh, sm] = row.horario_inicio.slice(0, 5).split(':').map(Number)
      const [eh, em] = row.horario_fim.slice(0, 5).split(':').map(Number)
      const startHour = sh + sm / 60
      return {
        id: row.id, date: new Date(year, month - 1, day), start: startHour,
        duration: (eh + em / 60) - startHour, title: row.assunto, professor: row.professor,
        labs: row.labs, students: row.alunos, finalidade: row.finalidade,
        observations: row.observacoes, reservation: row,
      }
    }))
  }

  const submitReservation = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setWaitlistPayload(null)
    if (!workspace?.id || (!canReserve && !canManage)) { setFeedback('Seu perfil não tem permissão para criar reservas nesta unidade.'); return }
    if (editingId && !canManage) { setFeedback('Somente Apoio Acadêmico/NSA pode editar reservas.'); return }
    if (selectedLabs.length === 0) { setFeedback('Selecione pelo menos um laboratório.'); return }
    if (form.end <= form.start) { setFeedback('O horário final precisa ser posterior ao inicial.'); return }
    if (form.start < '07:00' || form.end > '20:00') { setFeedback('A agenda permite reservas entre 07:00 e 20:00.'); return }
    const payload: LabReservationInput = {
      professor: form.professor.trim(), assunto: form.subject.trim(), finalidade: form.description.trim(),
      observacoes: form.observations.trim(), alunos: form.students ? Number(form.students) : null,
      data: form.date, horario_inicio: form.start, horario_fim: form.end, labs: selectedLabs,
    }
    setSaving(true)
    setFeedback('')
    try {
      if (editingId) {
        await updateLabReservation(workspace.id, editingId, payload)
        setAuditByReservation((current) => { const next = { ...current }; delete next[editingId]; return next })
      } else if (recurrenceFrequency !== 'none') {
        if (!recurrenceUntil || recurrenceUntil <= form.date) {
          throw new Error('Escolha uma data final posterior à primeira ocorrência.')
        }
        const [year, month, day] = form.date.split('-').map(Number)
        const firstDate = new Date(year, month - 1, day)
        const intervalDays = recurrenceFrequency === 'weekly' ? 7 : 14
        const occurrenceDates = [form.date]
        for (let cursor = addDays(firstDate, intervalDays); dateInputValue(cursor) <= recurrenceUntil; cursor = addDays(cursor, intervalDays)) {
          occurrenceDates.push(dateInputValue(cursor))
          if (occurrenceDates.length > 52) throw new Error('A recorrência excede o limite de 52 ocorrências.')
        }
        if (occurrenceDates.length < 2) throw new Error('O período escolhido não contém uma segunda ocorrência.')
        await createLabReservationSeries(
          workspace.id,
          occurrenceDates.map((date) => ({ ...payload, data: date })),
          { frequency: 'weekly', interval: recurrenceFrequency === 'weekly' ? 1 : 2, until: recurrenceUntil },
        )
      } else await createLabReservation(workspace.id, payload, canManage ? 'ativa' : 'pendente')
      setFormOpen(false)
      setEditingId(null)
        setFeedback(editingId ? 'Reserva atualizada com sucesso.' : recurrenceFrequency !== 'none' ? 'Série de reservas criada em uma única operação.' : canManage ? 'Reserva criada e confirmada.' : 'Solicitação enviada para aprovação do Apoio Acadêmico/NSA.')
      try {
        await reloadReservations()
      } catch {
        setLoadError('Reserva salva, mas a agenda não atualizou. Recarregue esta semana.')
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (recurrenceFrequency === 'none' && (message.includes('lab_reservation_conflict') || message.includes('lab_reservation_maintenance_block'))) setWaitlistPayload(payload)
      setFeedback(message.includes('lab_reservation_conflict')
        ? 'Conflito de horário: um dos laboratórios selecionados já está reservado nesse período.'
        : message.includes('lab_reservation_maintenance_block')
          ? 'O laboratório está bloqueado para manutenção nesse intervalo.'
          : message.includes('lab_reservation_date_in_past')
          ? 'Não é possível criar ou reagendar reservas para datas passadas.'
          : message.includes('lab_reservation_start_in_past')
            ? 'Escolha um horário futuro para a reserva.'
            : 'Não foi possível salvar. Verifique os dados e suas permissões.')
    } finally { setSaving(false) }
  }

  const moveReservation = async (reservationId: string, date: string, startHour: number) => {
    const item = reservations.find((entry) => entry.id === reservationId)
    if (!workspace?.id || !canManage || !item) return
    const endHour = startHour + item.duration
    if (startHour < HOUR_START || endHour > HOUR_END || isPastAgendaSlot(new Date(date + 'T12:00:00'), startHour)) {
      setFeedback('A reserva precisa permanecer dentro do expediente e em um horário futuro.')
      return
    }
    setSaving(true)
    try {
      await updateLabReservation(workspace.id, reservationId, {
        professor: item.reservation.professor,
        assunto: item.reservation.assunto,
        finalidade: item.reservation.finalidade,
        observacoes: item.reservation.observacoes || '',
        alunos: item.reservation.alunos,
        data: date,
        horario_inicio: formatHour(startHour),
        horario_fim: formatHour(endHour),
        labs: item.reservation.labs,
      })
      await reloadReservations()
      setFeedback('Reserva movida. O banco revalidou conflitos e bloqueios.')
    } catch {
      setFeedback('Não foi possível mover: o horário pode estar ocupado ou bloqueado.')
    } finally {
      setSaving(false)
      setDraggingReservationId(null)
    }
  }

  const resizeReservation = async (item: AgendaEvent, duration: number) => {
    if (!workspace?.id || !canManage) return
    const endHour = item.start + duration
    if (duration < 0.5 || endHour > HOUR_END) {
      setFeedback('A duração precisa respeitar o expediente até 20:00.')
      return
    }
    setSaving(true)
    try {
      await updateLabReservation(workspace.id, item.id, {
        professor: item.reservation.professor,
        assunto: item.reservation.assunto,
        finalidade: item.reservation.finalidade,
        observacoes: item.reservation.observacoes || '',
        alunos: item.reservation.alunos,
        data: item.reservation.data,
        horario_inicio: item.reservation.horario_inicio,
        horario_fim: formatHour(endHour),
        labs: item.reservation.labs,
      })
      await reloadReservations()
      setFeedback('Duração atualizada. O banco revalidou conflitos e bloqueios.')
    } catch {
      setFeedback('Não foi possível redimensionar: o novo intervalo pode estar ocupado ou bloqueado.')
    } finally {
      setSaving(false)
      setResizeState(null)
    }
  }

  const cancelReservation = async () => {
    if (!workspace?.id || !editingId || !canManage) return
    setSaving(true)
    try {
      await cancelLabReservation(workspace.id, editingId)
      setFormOpen(false)
      setEditingId(null)
        setFeedback('Reserva cancelada.')
      try {
        await reloadReservations()
      } catch {
        setLoadError('Cancelamento salvo, mas a agenda não atualizou. Recarregue esta semana.')
      }
    } catch {
      setFeedback('Não foi possível cancelar a reserva. Verifique sua permissão.')
    } finally { setSaving(false) }
  }


  const pendingReservations = useMemo(
    () => reservations.filter((item) => item.reservation.status === 'pendente'),
    [reservations],
  )

  const decideReservation = async (reservationId: string, approve: boolean) => {
    if (!workspace?.id || !canManage || saving) return
    const reason = approve ? undefined : window.prompt('Informe o motivo da rejeição:')
    if (!approve && (reason == null || reason.trim().length < 3)) {
      setFeedback('A rejeição exige um motivo com pelo menos 3 caracteres.')
      return
    }
    setSaving(true)
    setFeedback('')
    try {
      await decideLabReservation(workspace.id, reservationId, approve, reason || undefined)
      await reloadReservations()
      setFeedback(approve ? 'Solicitação aprovada.' : 'Solicitação rejeitada e horário liberado.')
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setFeedback(message.includes('lab_reservation_conflict')
        ? 'Não foi possível aprovar: o horário entrou em conflito com outra reserva.'
        : 'Não foi possível registrar a decisão. Atualize a agenda e tente novamente.')
    } finally {
      setSaving(false)
    }
  }

  const loadHistoricalAudit = async (reservationId: string) => {
    if (!workspace?.id || auditLoading[reservationId]) return
    setAuditLoading((current) => ({ ...current, [reservationId]: true }))
    try {
      const history = await fetchLabReservationAudit(workspace.id, reservationId)
      setAuditByReservation((current) => ({ ...current, [reservationId]: history }))
    } catch {
      setAuditByReservation((current) => ({ ...current, [reservationId]: [] }))
    } finally {
      setAuditLoading((current) => ({ ...current, [reservationId]: false }))
    }
  }

  const showReservationDetails = (item: AgendaEvent) => {
    setHoveredReservationId(item.id)
  }

  const openReservationDetails = (item: AgendaEvent) => {
    setSelectedReservation(item)
    void loadHistoricalAudit(item.id)
  }

  const toggleLab = (lab: LabId) => {
    setVisibleLabs((current) => current.includes(lab)
      ? current.filter((item) => item !== lab)
      : [...current, lab])
  }

  const suggestSlots = async () => {
    if (!workspace?.id) return
    const toMinutes = (value: string) => {
      const [hours, minutes] = value.split(':').map(Number)
      return hours * 60 + minutes
    }
    const duration = Math.max(30, toMinutes(form.end) - toMinutes(form.start))
    setSuggestingSlots(true)
    setFeedback('')
    try {
      // Consulta somente a data escolhida, sob demanda, para não sugerir sobre uma agenda desatualizada.
      const [dayReservations, dayBlocks] = await Promise.all([
        fetchLabReservations(workspace.id, form.date, form.date),
        fetchLabReservationBlocks(workspace.id, form.date, form.date),
      ])
      const slots = suggestAvailableSlots(form.date, duration, selectedLabs, dayReservations, new Date(), 3, dayBlocks)
      setSuggestedSlots(slots)
      setFeedback(slots.length ? '' : 'Não encontramos horários livres com essa duração e seleção de laboratórios.')
    } catch {
      setSuggestedSlots([])
      setFeedback('Não foi possível consultar a disponibilidade desta data.')
    } finally {
      setSuggestingSlots(false)
    }
  }

  const moveMobileDay = (delta: number) => {
    const next = mobileDayIndex + delta
    if (next < 0) {
      setWeek((current) => addDays(current, -7))
      setMobileDayIndex(6)
    } else if (next > 6) {
      setWeek((current) => addDays(current, 7))
      setMobileDayIndex(0)
    } else {
      setMobileDayIndex(next)
    }
  }

  const isBlockOnDate = (block: LabReservationBlock, date: Date) => {
    const key = dateInputValue(date)
    const end = block.repeat_until || block.ends_on
    if (key < block.starts_on || key > end) return false
    return block.repeat_days.length === 0 || block.repeat_days.includes(date.getDay())
  }

  const toggleMaintenanceDay = (day: number) => {
    setMaintenanceForm((current) => ({
      ...current,
      repeat_days: current.repeat_days.includes(day)
        ? current.repeat_days.filter((value) => value !== day)
        : [...current.repeat_days, day].sort((a, b) => a - b),
    }))
  }

  const decidePublicRequest = async (item: LabReservationPublicRequest, approve: boolean) => {
    if (!workspace?.id || !canManage || saving) return
    const reason = approve ? undefined : window.prompt('Informe o motivo da recusa:')
    if (!approve && (reason == null || reason.trim().length < 3)) return
    const actionLabel = approve ? 'aprovação' : 'recusa'
    const template = approve
      ? `Olá, ${item.requester_name}.\n\nSua solicitação de reserva do laboratório foi APROVADA.\n\nUnidade: ${activeWorkspace}\nData: ${item.data}\nHorário: ${item.horario_inicio.slice(0, 5)} às ${item.horario_fim.slice(0, 5)}\nLaboratório(s): ${item.labs.join(', ')}\nAssunto: ${item.assunto}\n\nAtenciosamente,\nNSA`
      : `Olá, ${item.requester_name}.\n\nSua solicitação de reserva do laboratório não foi aprovada.\n\nUnidade: ${activeWorkspace}\nData: ${item.data}\nHorário: ${item.horario_inicio.slice(0, 5)} às ${item.horario_fim.slice(0, 5)}\nMotivo: ${reason}\n\nEm caso de dúvidas, entre em contato com o NSA.\n\nAtenciosamente,\nNSA`
    setSaving(true)
    try {
      await decideLabReservationPublicRequest(workspace.id, item.id, approve, reason || undefined)
      let copied = false
      try {
        await navigator.clipboard?.writeText(`Para: ${item.requester_email}\nAssunto: ${approve ? 'Solicitação de reserva aprovada' : 'Solicitação de reserva não aprovada'}\n\n${template}`)
        copied = true
      } catch { /* decisão permanece salva; a cópia é uma conveniência */ }
      setPublicRequests((current) => current.filter((row) => row.id !== item.id))
      await reloadReservations()
      setFeedback(copied
        ? `Solicitação ${approve ? 'aprovada' : 'recusada'}. Modelo de e-mail da ${actionLabel} copiado para envio manual.`
        : `Solicitação ${approve ? 'aprovada' : 'recusada'}. A decisão foi salva, mas o navegador não permitiu copiar o modelo de e-mail.`)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setFeedback(message.includes('lab_reservation_conflict') ? 'Não foi possível aprovar: o horário entrou em conflito com outra reserva ou bloqueio.' : 'Não foi possível registrar a decisão. Verifique as permissões e tente novamente.')
    } finally { setSaving(false) }
  }

  const joinWaitlist = async () => {
    if (!workspace?.id || !waitlistPayload) return
    setSaving(true)
    try {
      const entry = await createLabWaitlistEntry(workspace.id, {
        data: waitlistPayload.data,
        horario_inicio: waitlistPayload.horario_inicio,
        horario_fim: waitlistPayload.horario_fim,
        labs: waitlistPayload.labs,
      })
      setWaitlistEntries((current) => [entry, ...current.filter((item) => item.id !== entry.id)])
      setWaitlistPayload(null)
      setFeedback('Você entrou na lista de espera. Avisaremos quando o intervalo estiver realmente livre.')
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (message.includes('lab_waitlist_slot_is_available')) {
        setWaitlistPayload(null)
        await reloadReservations()
        setFeedback('Esse horário já está livre. Atualizamos a agenda; você pode solicitar a reserva normalmente.')
      } else {
        setFeedback('Não foi possível entrar na lista de espera. Verifique sua permissão e os dados.')
      }
    } finally {
      setSaving(false)
    }
  }

  const leaveWaitlist = async (id: string) => {
    if (!workspace?.id || saving) return
    setSaving(true)
    try {
      const cancelled = await cancelLabWaitlistEntry(workspace.id, id)
      if (cancelled) setWaitlistEntries((current) => current.map((item) => item.id === id ? { ...item, status: 'cancelada' } : item))
    } catch {
      setFeedback('Não foi possível cancelar sua entrada na lista de espera.')
    } finally {
      setSaving(false)
    }
  }

  const submitMaintenanceBlock = async () => {
    if (!workspace?.id) {
      setFeedback('Selecione uma unidade antes de criar um bloqueio.')
      return
    }
    if (!canManage) {
      setFeedback('Seu perfil não tem permissão para criar bloqueios de manutenção.')
      return
    }
    if (!maintenanceForm.reason.trim() || maintenanceForm.reason.trim().length < 3) {
      setFeedback('Informe um motivo com pelo menos 3 caracteres.')
      return
    }
    if (maintenanceForm.labs.length === 0) {
      setFeedback('Selecione pelo menos um laboratório.')
      return
    }
    if (maintenanceForm.ends_on < maintenanceForm.starts_on) {
      setFeedback('A data final não pode ser anterior à data inicial.')
      return
    }
    const repeating = maintenanceForm.repeat_days.length > 0
    const until = repeating ? maintenanceForm.repeat_until : maintenanceForm.ends_on
    if (repeating && (!until || until < maintenanceForm.starts_on)) {
      setFeedback('Informe uma data final válida para a recorrência.')
      return
    }
    if (maintenanceForm.horario_fim <= maintenanceForm.horario_inicio) {
      setFeedback('O horário final do bloqueio precisa ser posterior ao inicial.')
      return
    }
    setMaintenanceSaving(true)
    setFeedback('')
    try {
      const affected = await fetchLabReservations(workspace.id, maintenanceForm.starts_on, until)
      const conflicts = affected.filter((row) => {
        if (!['ativa', 'pendente'].includes(row.status)) return false
        if (!maintenanceForm.labs.some((lab) => row.labs.includes(lab))) return false
        if (repeating && !maintenanceForm.repeat_days.includes(new Date(row.data + 'T12:00:00').getDay())) return false
        return row.horario_inicio < maintenanceForm.horario_fim && row.horario_fim > maintenanceForm.horario_inicio
      })
      if (conflicts.length) {
        const names = conflicts.slice(0, 3).map((row) => row.assunto + ' (' + row.data + ' ' + row.horario_inicio.slice(0, 5) + ')').join('; ')
        setFeedback('Bloqueio não criado: existem reservas/solicitações nesse intervalo. Revise: ' + names)
        return
      }
      const createdBlock = await createLabReservationBlock(workspace.id, {
        starts_on: maintenanceForm.starts_on,
        ends_on: repeating ? maintenanceForm.starts_on : maintenanceForm.ends_on,
        repeat_until: repeating ? maintenanceForm.repeat_until : null,
        repeat_days: maintenanceForm.repeat_days,
        horario_inicio: maintenanceForm.horario_inicio,
        horario_fim: maintenanceForm.horario_fim,
        labs: maintenanceForm.labs,
        reason: maintenanceForm.reason.trim(),
      })

      // A criação já foi confirmada pelo banco: não transforme uma falha de refresh
      // em uma falsa mensagem de falha da operação nem incentive duplicatas.
      setMaintenanceBlocks((current) => [...current.filter((item) => item.id !== createdBlock.id), createdBlock])
      setMaintenanceOpen(false)
      setMaintenanceForm((current) => ({ ...current, reason: '', repeat_days: [], repeat_until: '' }))
      setFeedback('Bloqueio de manutenção criado.')

      try {
        const rows = await fetchLabReservationBlocks(workspace.id, dateInputValue(week), dateInputValue(addDays(week, 6)))
        setMaintenanceBlocks(rows)
      } catch {
        setFeedback('Bloqueio criado com sucesso, mas a agenda não conseguiu atualizar a lista. Ele será sincronizado ao recarregar.')
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setFeedback(message.includes('lab_reservation_block_conflicts_with_reservations')
        ? 'O bloqueio conflita com uma reserva. Atualize a agenda e revise os horários.'
        : 'Não foi possível criar o bloqueio de manutenção. Verifique os dados e as permissões.')
    } finally {
      setMaintenanceSaving(false)
    }
  }

  const removeMaintenanceBlock = async (id: string) => {
    if (!workspace?.id || !canManage || maintenanceSaving) return
    setMaintenanceSaving(true)
    try {
      await cancelLabReservationBlock(workspace.id, id)
      setMaintenanceBlocks((current) => current.filter((block) => block.id !== id))
      setFeedback('Bloqueio de manutenção cancelado.')
    } catch {
      setFeedback('Não foi possível cancelar o bloqueio.')
    } finally {
      setMaintenanceSaving(false)
    }
  }

  const exportAgenda = () => {
    const headers = ['Data', 'Início', 'Fim', 'Laboratórios', 'Professor', 'Assunto', 'Finalidade', 'Solicitado por', 'Status', 'Motivo da rejeição']
    const rows = reservations.map(({ reservation }) => [
      reservation.data.slice(0, 10), reservation.horario_inicio.slice(0, 5),
      reservation.horario_fim.slice(0, 5), reservation.labs.join(' + '),
      reservation.professor, reservation.assunto, reservation.finalidade,
      reservation.created_by_name || '', reservation.status, reservation.rejection_reason || '',
    ])
    // Neutraliza fórmulas em células controladas por usuários antes de abrir no Excel/Sheets.
    const csvCell = (value: string) => {
      const raw = String(value ?? '')
      const safe = /^[\s\u0000-\u001f]*[=+\-@]/.test(raw) ? "'" + raw : raw
      return '"' + safe.replace(/"/g, '""') + '"'
    }
    const csv = '\uFEFF' + [headers, ...rows].map((row) => row.map(csvCell).join(';')).join('\r\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'reservalab-agenda-' + dateInputValue(week) + '.csv'
    link.click()
    URL.revokeObjectURL(url)
  }

  const toggleSelectedLab = (lab: LabId) => {
    setWaitlistPayload(null)
    setSuggestedSlots([])
    setSelectedLabs((current) => current.includes(lab)
      ? current.filter((item) => item !== lab)
      : [...current, lab])
  }



  const labelStyle = { display: 'block', marginBottom: 6, color: 'var(--text-secondary)', fontSize: 12, fontWeight: 650 } as const

  return (
    <div style={{ maxWidth: 1500, margin: '0 auto', minHeight: '100vh', padding: '6.5rem 1.5rem 5rem', color: 'var(--text-primary)' }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', marginBottom: 22 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 5 }}>
            <CalendarDays size={24} color="var(--accent)" />
            <h1 style={{ fontSize: 27, lineHeight: 1.2, fontWeight: 800, letterSpacing: '-0.04em' }}>Agenda de laboratórios</h1>
          </div>
          <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>Visualização semanal por horário · {activeWorkspace}</p>
        </div>
        {canManage && <button type="button" onClick={() => setMaintenanceOpen(true)} style={{ ...smallButton, minHeight: 42 }}>Bloquear manutenção</button>}
        <button type="button" onClick={exportAgenda} style={{ ...smallButton, minHeight: 42 }}>Exportar CSV</button>
        {(canReserve || canManage) && <button type="button" onClick={openForm} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, border: 0, borderRadius: 11, padding: '11px 16px', background: 'var(--accent)', color: '#fff', fontWeight: 700, fontSize: 13, cursor: 'pointer', boxShadow: '0 5px 16px var(--accent-ring)' }}>
          <Plus size={17} /> Adicionar reserva
        </button>}
      </div>

      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '11px 13px', border: '1px solid var(--border)', borderRadius: 12, background: 'var(--bg-card)', marginBottom: 18 }}>
        <Info size={16} color="var(--accent)" style={{ flexShrink: 0, marginTop: 1 }} />
        <p style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--text-secondary)' }}>
          {loading ? 'Carregando reservas do Supabase…' : loadError || feedback || (reservations.length === 0 ? 'Nenhuma reserva ativa nesta semana. Clique em um horário livre para iniciar uma solicitação.' : reservations.length + ' reserva(s) ativa(s) nesta semana.')}
        </p>
      </div>

      {canManage && (
        <section id="reservelab-pending-requests" aria-label="Solicitações de técnicos aguardando aprovação" style={{ border: '1px solid var(--border)', borderRadius: 14, background: 'var(--bg-card)', padding: 16, marginBottom: 18 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 12 }}>
            <h2 style={{ fontSize: 15, fontWeight: 800 }}>Solicitações de técnicos</h2>
            <span style={{ borderRadius: 999, padding: '3px 9px', background: 'var(--accent-soft)', color: 'var(--accent)', fontSize: 11, fontWeight: 800 }}>{pendingReservations.length} pendente(s)</span>
          </div>
          <div style={{ display: 'grid', gap: 9 }}>
            {pendingReservations.length === 0 && (
              <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>Nenhuma solicitação de técnico aguardando decisão.</p>
            )}
            {pendingReservations.map((item) => (
              <article key={item.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', border: '1px solid var(--border)', borderRadius: 11, padding: 11 }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <p style={{ fontSize: 12, fontWeight: 800 }}>{item.title} · {item.professor}</p>
                  <p style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>
                    {formatDate(item.date, { day: '2-digit', month: '2-digit', year: 'numeric' })} · {formatHour(item.start)}–{formatHour(item.start + item.duration)} · {item.labs.map(labLabel).join(' + ')}
                  </p>
                  <p style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 3 }}>
                    Solicitado por {item.reservation.created_by_name || 'Usuário não identificado'}
                  </p>
                  {hasRequestConflict(dateInputValue(item.date), formatHour(item.start), formatHour(item.start + item.duration), item.labs, item.id) && (
                    <p role="status" style={{ fontSize: 10, fontWeight: 800, color: '#d97706', marginTop: 5 }}>Possível conflito nos dados carregados da agenda. Confira antes de decidir.</p>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 7 }}>
                  <button type="button" disabled={saving} onClick={() => void decideReservation(item.id, false)} style={{ ...smallButton, color: '#dc2626' }}>Rejeitar</button>
                  <button type="button" disabled={saving} onClick={() => void decideReservation(item.id, true)} style={{ ...smallButton, background: 'var(--accent)', color: '#fff', borderColor: 'var(--accent)' }}>Aprovar</button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {canManage && historicalReservations.length > 0 && (
        <section aria-label="Histórico de decisões e reservas encerradas" style={{ border: '1px solid var(--border)', borderRadius: 14, background: 'var(--bg-card)', padding: 15, marginBottom: 16 }}>
          <h2 style={{ fontSize: 14, fontWeight: 800, marginBottom: 10 }}>Histórico de decisões e reservas encerradas</h2>
          <div style={{ display: 'grid', gap: 8 }}>
            {historicalReservations.slice(0, 30).map((row) => {
              const history = auditByReservation[row.id]
              return <article key={row.id} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ minWidth: 0 }}>
                    <p style={{ fontSize: 11, fontWeight: 800 }}>{row.assunto} · {row.professor}</p>
                    <p style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 3 }}>
                      {row.data.slice(8, 10)}/{row.data.slice(5, 7)}/{row.data.slice(0, 4)} · {row.horario_inicio.slice(0, 5)}–{row.horario_fim.slice(0, 5)} · {row.labs.join(' + ')}
                    </p>
                  </div>
                  <span style={{ fontSize: 10, fontWeight: 800, color: row.status === 'rejeitada' ? '#dc2626' : 'var(--text-muted)' }}>
                    {row.status === 'rejeitada' ? 'REJEITADA' : row.status === 'cancelada' ? 'CANCELADA' : 'CONCLUÍDA'}
                  </span>
                </div>
                {row.rejection_reason && <p style={{ fontSize: 10, color: '#dc2626', marginTop: 5 }}>Motivo: {row.rejection_reason}</p>}
                <p style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 4 }}>Solicitado por {row.created_by_name || 'Usuário não identificado'}</p>
                <button type="button" onClick={() => void loadHistoricalAudit(row.id)} disabled={!!auditLoading[row.id]} style={{ ...smallButton, marginTop: 7 }}>
                  {auditLoading[row.id] ? 'Carregando histórico…' : history ? 'Atualizar histórico' : 'Ver histórico'}
                </button>
                {history && history.length > 0 && <div style={{ display: 'grid', gap: 5, marginTop: 8 }}>
                  {history.map((entry) => {
                    const decisionLabel = entry.before_data?.status === 'pendente'
                      ? entry.after_data.status === 'ativa' ? 'aprovou a solicitação' : entry.after_data.status === 'rejeitada' ? 'rejeitou a solicitação' : null
                      : null
                    const actionLabel = decisionLabel || (entry.action === 'created' ? 'criou' : entry.action === 'cancelled' ? 'cancelou' : entry.action === 'completed' ? 'concluiu' : 'alterou')
                    return <div key={entry.id} style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 10, color: 'var(--text-secondary)' }}>
                      {entry.actor_avatar ? <img src={entry.actor_avatar} alt="" style={{ width: 22, height: 22, borderRadius: '50%', objectFit: 'cover' }} /> : <span style={{ width: 22, height: 22, borderRadius: '50%', display: 'grid', placeItems: 'center', background: 'var(--accent-soft)', fontWeight: 800 }}>{entry.actor_name.slice(0, 1).toUpperCase()}</span>}
                      <span><strong>{entry.actor_name}</strong> · {actionLabel} · {formatDate(new Date(entry.created_at), { day: '2-digit', month: '2-digit' })} {formatDate(new Date(entry.created_at), { hour: '2-digit', minute: '2-digit' })}</span>
                    </div>
                  })}
                </div>}
                {history?.length === 0 && <p style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 6 }}>Nenhum evento de auditoria disponível.</p>}
              </article>
            })}
          </div>
        </section>
      )}

      <div id="reservelab-request-queue" style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8, scrollMarginTop: 100 }}><button type="button" onClick={() => setWaitlistOpen((value) => !value)} style={smallButton}>{waitlistOpen ? 'Fechar fila de solicitações' : 'Abrir fila de solicitações e lista de espera'}</button></div>
      {waitlistOpen && canManage && (
        <section aria-label="Solicitações públicas de professores" style={{ border: '1px solid var(--border)', borderRadius: 14, background: 'var(--bg-card)', padding: 15, marginBottom: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <h2 style={{ fontSize: 14, fontWeight: 800 }}>Fila de solicitações de reservas</h2>
            <span style={{ fontSize: 11, fontWeight: 800, color: 'var(--accent)' }}>{publicRequests.length} aguardando NSA</span>
          </div>
          <p style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 10 }}>Confirme a identidade do professor antes de decidir. O LabHub não envia e-mails: após a decisão, copie o modelo e faça o envio manualmente.</p>
          <div style={{ display: 'grid', gap: 9 }}>
            {publicRequests.length === 0 && (
              <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>Nenhum pedido público aguardando decisão.</p>
            )}
            {publicRequests.map((item) => <article key={item.id} style={{ border: '1px solid var(--border)', borderRadius: 11, padding: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <p style={{ fontSize: 12, fontWeight: 800 }}>{item.requester_name} · {item.requester_email}</p>
                  <p style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>Professor responsável: {item.professor}</p>
                  <p style={{ fontSize: 11, marginTop: 5 }}>{item.assunto} · {item.data} · {item.horario_inicio.slice(0, 5)}–{item.horario_fim.slice(0, 5)} · {item.labs.join(' + ')}</p>
                  <p style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 5 }}>{item.finalidade}</p>
                  {hasRequestConflict(item.data.slice(0, 10), item.horario_inicio, item.horario_fim, item.labs) && (
                    <p role="status" style={{ fontSize: 10, fontWeight: 800, color: '#d97706', marginTop: 5 }}>Possível conflito: confira reservas e bloqueios antes de decidir.</p>
                  )}
                  {item.alunos != null && <p style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 3 }}>Quantidade de alunos: {item.alunos}</p>}
                  {item.observacoes && <p style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 3 }}>Observações: {item.observacoes}</p>}
                </div>
                <div style={{ display: 'flex', gap: 7, alignItems: 'flex-start' }}>
                  <button type="button" disabled={saving} onClick={() => void decidePublicRequest(item, false)} style={{ ...smallButton, color: '#dc2626' }}>Recusar</button>
                  <button type="button" disabled={saving} onClick={() => void decidePublicRequest(item, true)} style={{ ...smallButton, background: 'var(--accent)', color: '#fff', borderColor: 'var(--accent)' }}>Aprovar</button>
                </div>
              </div>
            </article>)}
          </div>
        </section>
      )}

      {waitlistOpen && waitlistEntries.length > 0 && (
        <section aria-label="Lista de espera" style={{ border: '1px solid var(--border)', borderRadius: 14, background: 'var(--bg-card)', padding: 15, marginBottom: 16 }}>
          <h2 style={{ fontSize: 14, fontWeight: 800, marginBottom: 10 }}>Lista de espera</h2>
          <div style={{ display: 'grid', gap: 7 }}>
            {waitlistEntries.map((entry) => <div key={entry.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', borderBottom: '1px solid var(--border)', padding: '7px 0' }}>
              <div>
                <p style={{ fontSize: 11, fontWeight: 750 }}>{entry.data} · {entry.horario_inicio.slice(0, 5)}–{entry.horario_fim.slice(0, 5)} · {entry.labs.join(' + ')}</p>
                <p style={{ fontSize: 10, color: 'var(--text-muted)' }}>{entry.status === 'aguardando' ? 'Aguardando liberação' : entry.status === 'notificada' ? 'Horário liberado · notificação enviada' : 'Entrada cancelada'}</p>
              </div>
              {entry.created_by === user?.id && entry.status === 'aguardando' && <button type="button" disabled={saving} onClick={() => void leaveWaitlist(entry.id)} style={{ ...smallButton, color: '#dc2626' }}>Sair da lista</button>}
            </div>)}
          </div>
        </section>
      )}

      {isMobile && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 12, padding: '10px 12px', border: '1px solid var(--border)', borderRadius: 12, background: 'var(--bg-card)' }}>
          <button type="button" aria-label="Dia anterior" onClick={() => moveMobileDay(-1)} style={iconButton}><ArrowLeft size={16} /></button>
          <strong style={{ fontSize: 13 }}>{formatDate(days[mobileDayIndex].date, { weekday: 'long', day: '2-digit', month: 'long' })}</strong>
          <button type="button" aria-label="Próximo dia" onClick={() => moveMobileDay(1)} style={iconButton}><ArrowRight size={16} /></button>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '250px minmax(0, 1fr)', gap: 14, alignItems: 'start' }}>
        <aside aria-label="Calendário mensal" style={{ border: '1px solid var(--border)', borderRadius: 14, background: 'var(--bg-card)', padding: 14, boxShadow: 'var(--shadow-card)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 12 }}>
            <button type="button" aria-label="Mês anterior" onClick={() => setMonthCursor((value) => new Date(value.getFullYear(), value.getMonth() - 1, 1))} style={iconButton}><ArrowLeft size={15} /></button>
            <strong style={{ fontSize: 13, textTransform: 'capitalize' }}>{monthLabel}</strong>
            <button type="button" aria-label="Próximo mês" onClick={() => setMonthCursor((value) => new Date(value.getFullYear(), value.getMonth() + 1, 1))} style={iconButton}><ArrowRight size={15} /></button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 3, marginBottom: 5 }}>
            {['S', 'T', 'Q', 'Q', 'S', 'S', 'D'].map((day, index) => <span key={index} style={{ textAlign: 'center', fontSize: 10, fontWeight: 800, color: 'var(--text-muted)', padding: '5px 0' }}>{day}</span>)}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 3 }}>
            {monthDays.map((date) => {
              const key = dateInputValue(date)
              const selected = dateInputValue(date) >= dateInputValue(week) && dateInputValue(date) <= dateInputValue(addDays(week, 6))
              const inMonth = date.getMonth() === monthCursor.getMonth()
              const hasReservation = reservations.some((item) => dateInputValue(item.date) === key)
              const hasMaintenance = maintenanceBlocks.some((block) => isBlockOnDate(block, date))
              const today = key === dateInputValue(new Date())
              return <button key={key} type="button" aria-label={`Selecionar ${formatDate(date, { day: '2-digit', month: 'long', year: 'numeric' })}`} aria-pressed={selected} onClick={() => { setWeek(startOfWeek(date)); setMonthCursor(new Date(date.getFullYear(), date.getMonth(), 1)); setMobileDayIndex((date.getDay() + 6) % 7) }} style={{ minWidth: 0, aspectRatio: '1', display: 'grid', placeItems: 'center', position: 'relative', border: today ? '1px solid var(--accent)' : '1px solid transparent', borderRadius: 8, background: selected ? 'var(--accent-soft)' : 'transparent', color: inMonth ? 'var(--text-primary)' : 'var(--text-muted)', opacity: inMonth ? 1 : .42, fontSize: 11, fontWeight: selected || today ? 850 : 550, cursor: 'pointer' }}>
                {date.getDate()}
                {(hasReservation || hasMaintenance) && <span style={{ position: 'absolute', bottom: 3, width: 4, height: 4, borderRadius: 99, background: hasMaintenance ? '#d97706' : 'var(--accent)' }} />}
              </button>
            })}
          </div>
          <button type="button" onClick={() => { const today = new Date(); setMonthCursor(new Date(today.getFullYear(), today.getMonth(), 1)); setWeek(startOfWeek(today)); setMobileDayIndex((today.getDay() + 6) % 7) }} style={{ ...smallButton, width: '100%', marginTop: 12, color: 'var(--accent)' }}>Ir para hoje</button>
          <div style={{ display: 'grid', gap: 6, marginTop: 12, fontSize: 10, color: 'var(--text-muted)' }}>
            <span>• Ponto azul: reserva no dia</span><span>• Ponto laranja: manutenção</span>
          </div>
        </aside>
        <section style={{ minWidth: 0, border: '1px solid var(--border)', borderRadius: 16, background: 'var(--bg-card)', overflow: 'hidden', boxShadow: 'var(--shadow-card)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', padding: '15px 18px', borderBottom: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <button type="button" aria-label="Semana anterior" onClick={() => setWeek((value) => addDays(value, -7))} style={iconButton}><ArrowLeft size={16} /></button>
              <button type="button" aria-label="Próxima semana" onClick={() => setWeek((value) => addDays(value, 7))} style={iconButton}><ArrowRight size={16} /></button>
            </div>
            <strong style={{ fontSize: 15 }}>{weekLabel}</strong>
            <button type="button" onClick={() => setWeek(startOfWeek(new Date()))} style={{ ...smallButton, color: 'var(--accent)' }}>Hoje</button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
            <span style={{ color: 'var(--text-muted)', fontSize: 11, fontWeight: 700, marginRight: 3 }}>LABORATÓRIOS</span>
            {availableLabs.map((lab) => {
              const active = visibleLabs.includes(lab)
              return <button key={lab} type="button" aria-pressed={active} onClick={() => toggleLab(lab)} style={{ ...smallButton, borderColor: active ? 'var(--accent)' : 'var(--border)', background: active ? 'var(--accent-soft)' : 'transparent', color: active ? 'var(--text-primary)' : 'var(--text-muted)' }}>{active ? <Check size={13} /> : null} {'Lab ' + Number(lab.slice(3))}</button>
            })}
          </div>
        </div>

        <div style={{ overflowX: 'auto' }}>
          <div style={{ minWidth: isMobile ? 280 : 900 }}>
            <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '76px minmax(220px, 1fr)' : '76px repeat(7, minmax(110px, 1fr))', borderBottom: '1px solid var(--border)' }}>
              <div />
              {agendaDays.map(({ label, date }) => {
                const today = dateInputValue(date) === dateInputValue(new Date())
                return <div key={label} style={{ padding: '12px 5px', textAlign: 'center', borderLeft: '1px solid var(--border)', background: today ? 'var(--accent-soft)' : 'transparent' }}>
                  <div style={{ color: today ? 'var(--accent)' : 'var(--text-muted)', fontSize: 10, fontWeight: 750, textTransform: 'uppercase' }}>{label}</div>
                  <div style={{ marginTop: 3, fontSize: 18, fontWeight: 750 }}>{formatDate(date, { day: '2-digit' })}</div>
                </div>
              })}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '76px minmax(220px, 1fr)' : '76px repeat(7, minmax(110px, 1fr))', maxHeight: 690, overflowY: 'auto' }}>
              <div>
                {Array.from({ length: HOUR_END - HOUR_START }, (_, index) => HOUR_START + index).map((hour) => <div key={hour} style={{ height: HOUR_HEIGHT, boxSizing: 'border-box', padding: '5px 10px 0 0', textAlign: 'right', color: 'var(--text-primary)', fontSize: 13, fontWeight: 800, fontVariantNumeric: 'tabular-nums', borderBottom: '1px solid var(--border)' }}>{String(hour).padStart(2, '0')}:00</div>)}
              </div>
              {agendaDays.map(({ date, label }) => {
                const now = new Date()
                const dayKey = dateInputValue(date)
                const todayKey = dateInputValue(now)
                const dayEvents = layoutOverlappingAgendaEvents(events.filter((event) => dateInputValue(event.date) === dayKey))
                const dayBlocks = maintenanceBlocks.filter((block) => isBlockOnDate(block, date) && block.labs.some((lab) => visibleLabs.includes(lab)))
                return <div key={label} style={{ position: 'relative', borderLeft: '1px solid var(--border)', background: dayKey === todayKey ? 'color-mix(in srgb, var(--accent-soft) 25%, transparent)' : 'transparent' }}>
                  {Array.from({ length: HOUR_END - HOUR_START }, (_, index) => {
                    const hour = HOUR_START + index
                    return <div key={hour} style={{ position: 'relative', height: HOUR_HEIGHT, borderBottom: '1px solid var(--border)' }}>
                      {[0, 1].map((halfHour) => {
                        const startHour = hour + halfHour * 0.5
                        const isPastSlot = isPastAgendaSlot(date, startHour, now)
                        const endHour = Math.min(HOUR_END, startHour + (startHour >= HOUR_END - 0.5 ? 0.5 : 1))
                        return <button
                          key={halfHour}
                          type="button"
                          aria-label={`Criar reserva às ${formatHour(startHour)} em ${label}`}
                          onClick={() => {
                            if ((!canReserve && !canManage) || isPastSlot || draggingReservationId) return
                            setWaitlistPayload(null)
                            openForm()
                            setForm((current) => ({ ...current, date: dayKey, start: formatHour(startHour), end: formatHour(endHour) }))
                          }}
                          onDragOver={(event) => { if (canManage && draggingReservationId && !isPastSlot) event.preventDefault() }}
                          onDrop={(event) => {
                            event.preventDefault()
                            const draggedId = event.dataTransfer.getData('text/plain') || draggingReservationId
                            if (draggedId) void moveReservation(draggedId, dayKey, startHour)
                          }}
                          disabled={(!canReserve && !canManage) || isPastSlot}
                          style={{
                            position: 'absolute', left: 0, right: 0,
                            top: halfHour * HOUR_HEIGHT / 2,
                            height: HOUR_HEIGHT / 2,
                            width: '100%', padding: 0, border: 0,
                            borderTop: halfHour ? '1px dashed color-mix(in srgb, var(--border) 65%, transparent)' : 0,
                            background: 'transparent',
                            cursor: (canReserve || canManage) && !isPastSlot ? 'pointer' : 'default',
                          }}
                        />
                      })}
                    </div>
                  })}
                  {dayBlocks.map((block) => {
                    const [startHour, startMinute] = block.horario_inicio.slice(0, 5).split(':').map(Number)
                    const [endHour, endMinute] = block.horario_fim.slice(0, 5).split(':').map(Number)
                    const start = startHour + startMinute / 60
                    const end = endHour + endMinute / 60
                    return <div key={block.id} title={'Manutenção: ' + block.reason} style={{
                      position: 'absolute', top: (start - HOUR_START) * HOUR_HEIGHT + 3,
                      left: 4, right: 4, height: (end - start) * HOUR_HEIGHT - 6,
                      zIndex: 0, overflow: 'hidden', borderRadius: 7, border: '1px dashed var(--text-muted)',
                      background: 'repeating-linear-gradient(135deg, color-mix(in srgb, var(--text-muted) 12%, transparent), color-mix(in srgb, var(--text-muted) 12%, transparent) 6px, transparent 6px, transparent 12px)',
                      padding: 5, boxSizing: 'border-box', pointerEvents: 'none',
                    }}>
                      <span style={{ fontSize: 9, fontWeight: 800, color: 'var(--text-secondary)' }}>MANUTENÇÃO · {block.reason}</span>
                    </div>
                  })}
                  {dayEvents.map(({ item, laneIndex, laneCount }) => {
                    const top = (item.start - HOUR_START) * HOUR_HEIGHT + 3
                    const height = item.duration * HOUR_HEIGHT - 6
                    const combined = item.labs.length > 1
                    const creatorName = item.reservation.created_by_name || 'Usuário não identificado'
                    return <div id={`lab-reservation-${item.id}`} key={item.id} draggable={canManage} onDragStart={(event) => { if (!canManage) return; setDraggingReservationId(item.id); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', item.id) }} onDragEnd={() => setDraggingReservationId(null)} onMouseEnter={() => void showReservationDetails(item)} onMouseLeave={() => setHoveredReservationId((current) => current === item.id ? null : current)} style={{ position: 'absolute', top, left: `calc(${laneIndex * 100 / laneCount}% + 2px)`, right: `calc(${(laneCount - laneIndex - 1) * 100 / laneCount}% + 2px)`, height: resizeState?.id === item.id ? resizeState.previewDuration * HOUR_HEIGHT - 6 : height, zIndex: hoveredReservationId === item.id ? 30 : 1, opacity: draggingReservationId === item.id ? .55 : 1, outline: highlightedReservationId === item.id ? '2px solid var(--accent)' : undefined, outlineOffset: highlightedReservationId === item.id ? 3 : undefined, boxShadow: highlightedReservationId === item.id ? '0 0 0 4px var(--accent-soft)' : undefined }}>
                      <button type="button" onClick={() => openReservationDetails(item)} title={item.title + ' · ' + item.professor} style={{ width: '100%', height: '100%', overflow: 'hidden', borderRadius: 8, padding: '7px 8px', boxSizing: 'border-box', background: combined ? 'color-mix(in srgb, #8b5cf6 16%, var(--bg-card))' : item.labs[0] === 'LAB01' ? 'color-mix(in srgb, var(--accent) 16%, var(--bg-card))' : 'color-mix(in srgb, #0ea5e9 16%, var(--bg-card))', border: 0, borderLeft: '3px solid ' + (combined ? '#8b5cf6' : item.labs[0] === 'LAB01' ? 'var(--accent)' : '#0ea5e9'), textAlign: 'left', cursor: 'pointer', color: 'var(--text-primary)' }}>
                        <div style={{ fontSize: 10, fontWeight: 800, marginBottom: 3 }}>{formatHour(item.start)} – {formatHour(item.start + item.duration)}</div>
                        <div style={{ fontSize: 11, fontWeight: 750, lineHeight: 1.25 }}>{item.title}</div>
                        {item.reservation.status === 'pendente' && <div style={{ display: 'inline-flex', marginTop: 3, borderRadius: 999, padding: '2px 6px', background: '#f59e0b22', color: '#b45309', fontSize: 9, fontWeight: 800 }}>AGUARDANDO NSA</div>}
                        <div style={{ fontSize: 10, color: 'var(--text-secondary)', marginTop: 3 }}>{item.labs.map((lab) => 'Lab ' + Number(lab.slice(3))).join(' + ')}</div>
                        <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>{item.professor}</div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 4, fontSize: 9, color: 'var(--text-secondary)' }}>
                          {item.reservation.created_by_avatar
                            ? <img src={item.reservation.created_by_avatar} alt="" style={{ width: 16, height: 16, borderRadius: '50%', objectFit: 'cover' }} />
                            : <span style={{ width: 16, height: 16, borderRadius: '50%', display: 'grid', placeItems: 'center', background: 'var(--accent-soft)', fontWeight: 800 }}>{creatorName.slice(0, 1).toUpperCase()}</span>}
                          <span>{creatorName}</span>
                        </div>
                      </button>
                      {canManage && <div
                        role="separator"
                        aria-label="Redimensionar reserva"
                        title="Arraste para ajustar a duração em blocos de 30 minutos"
                        onPointerDown={(event) => {
                          event.preventDefault()
                          event.stopPropagation()
                          event.currentTarget.setPointerCapture(event.pointerId)
                          setResizeState({ id: item.id, startY: event.clientY, previewDuration: item.duration })
                        }}
                        onPointerMove={(event) => {
                          if (resizeState?.id !== item.id) return
                          const delta = Math.round((event.clientY - resizeState.startY) / HOUR_HEIGHT * 2) / 2
                          setResizeState((current) => current?.id === item.id ? { ...current, previewDuration: Math.max(.5, Math.min(HOUR_END - item.start, item.duration + delta)) } : current)
                        }}
                        onPointerUp={() => {
                          if (resizeState?.id === item.id) void resizeReservation(item, resizeState.previewDuration)
                        }}
                        onPointerCancel={() => setResizeState(null)}
                        style={{ position: 'absolute', left: 5, right: 5, bottom: 0, height: 9, cursor: 'ns-resize', touchAction: 'none', zIndex: 5 }}
                      />}
                      {hoveredReservationId === item.id && <div role="tooltip" style={{ position: 'absolute', top: top > 350 ? 'auto' : height + 6, bottom: top > 350 ? height + 6 : 'auto', left: 0, width: 300, maxWidth: 'calc(100vw - 64px)', maxHeight: 260, overflowY: 'auto', padding: 12, border: '1px solid var(--border)', borderRadius: 12, background: 'var(--bg-card)', boxShadow: '0 12px 34px rgba(0,0,0,.22)', color: 'var(--text-primary)', pointerEvents: 'none', zIndex: 60 }}>
                        <div style={{ fontSize: 12, fontWeight: 800, marginBottom: 7 }}>{item.title}</div>
                        <div style={{ fontSize: 10, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                          <div><strong>Professor:</strong> {item.professor}</div>
                          <div><strong>Finalidade:</strong> {item.finalidade || 'Não informada'}</div>
                          <div><strong>Observações:</strong> {item.observations || 'Nenhuma'}</div>
                          <div><strong>Alunos:</strong> {item.students ?? 'Não informado'}</div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '9px 0', marginTop: 7, borderTop: '1px solid var(--border)' }}>
                          {item.reservation.created_by_avatar
                            ? <img src={item.reservation.created_by_avatar} alt="" style={{ width: 30, height: 30, borderRadius: '50%', objectFit: 'cover' }} />
                            : <span style={{ width: 30, height: 30, borderRadius: '50%', display: 'grid', placeItems: 'center', background: 'var(--accent-soft)', fontWeight: 800 }}>{creatorName.slice(0, 1).toUpperCase()}</span>}
                          <div><div style={{ fontSize: 10, fontWeight: 800 }}>Criada por {creatorName}</div><div style={{ fontSize: 9, color: 'var(--text-muted)' }}>{formatDate(new Date(item.reservation.created_at), { day: '2-digit', month: 'short', year: 'numeric' })}</div></div>
                        </div>

                      </div>}
                    </div>
                  })}
                </div>
              })}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', padding: '12px 18px', borderTop: '1px solid var(--border)' }}>
          {availableLabs.map((lab, index) => <span key={lab} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--text-muted)' }}><span style={{ width: 9, height: 9, borderRadius: 3, background: index === 0 ? 'var(--accent)' : index === 1 ? '#0ea5e9' : '#8b5cf6' }} /> {'Lab ' + (index + 1)}</span>)}
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--text-muted)' }}><span style={{ width: 9, height: 9, borderRadius: 3, background: '#8b5cf6' }} /> Reserva conjunta</span>
          <span style={{ marginLeft: 'auto', fontSize: 10, color: 'var(--text-muted)' }}>Clique em um espaço livre para iniciar o formulário</span>
        </div>
        </section>
      </div>

      {selectedReservation && <div role="presentation" onClick={() => setSelectedReservation(null)} style={{ position: 'fixed', inset: 0, zIndex: 280, background: 'rgba(8, 12, 24, .62)', display: 'flex', justifyContent: 'flex-end' }}>
        <section role="dialog" aria-modal="true" aria-labelledby="reservation-details-title" onClick={(event) => event.stopPropagation()} style={{ width: 'min(560px, 100%)', height: '100%', overflowY: 'auto', background: 'var(--bg-card)', borderLeft: '1px solid var(--border)', boxShadow: 'var(--shadow-elevated)', padding: 24 }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
            <div><p style={{ color: 'var(--accent)', fontSize: 10, fontWeight: 800, letterSpacing: '.1em', textTransform: 'uppercase' }}>ReservaLab · Detalhes</p><h2 id="reservation-details-title" style={{ fontSize: 22, fontWeight: 800, marginTop: 4 }}>{selectedReservation.title}</h2><p style={{ color: 'var(--text-muted)', fontSize: 12, marginTop: 4 }}>{selectedReservation.reservation.status === 'pendente' ? 'Aguardando aprovação' : selectedReservation.reservation.status === 'ativa' ? 'Reserva confirmada' : selectedReservation.reservation.status}</p></div>
            <button type="button" aria-label="Fechar detalhes" onClick={() => setSelectedReservation(null)} style={iconButton}><X size={17} /></button>
          </div>
          <div style={{ display: 'grid', gap: 12, marginTop: 22 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div><p style={labelStyle}>Professor / responsável</p><p style={{ fontSize: 13, fontWeight: 700 }}>{selectedReservation.professor}</p></div>
              <div><p style={labelStyle}>Laboratório(s)</p><p style={{ fontSize: 13, fontWeight: 700 }}>{selectedReservation.labs.map(labLabel).join(', ')}</p></div>
              <div><p style={labelStyle}>Data</p><p style={{ fontSize: 13, fontWeight: 700 }}>{formatDate(selectedReservation.date, { day: '2-digit', month: 'long', year: 'numeric' })}</p></div>
              <div><p style={labelStyle}>Horário</p><p style={{ fontSize: 13, fontWeight: 700 }}>{formatHour(selectedReservation.start)} – {formatHour(selectedReservation.start + selectedReservation.duration)}</p></div>
              <div><p style={labelStyle}>Quantidade de alunos</p><p style={{ fontSize: 13, fontWeight: 700 }}>{selectedReservation.students ?? 'Não informado'}</p></div>
              <div><p style={labelStyle}>Status</p><p style={{ fontSize: 13, fontWeight: 700 }}>{selectedReservation.reservation.status}</p></div>
            </div>
            <div><p style={labelStyle}>Finalidade</p><p style={{ fontSize: 13, whiteSpace: 'pre-wrap' }}>{selectedReservation.finalidade || 'Não informada'}</p></div>
            <div><p style={labelStyle}>Observações</p><p style={{ fontSize: 13, whiteSpace: 'pre-wrap' }}>{selectedReservation.observations || 'Nenhuma observação.'}</p></div>
            <div style={{ border: '1px solid var(--border)', borderRadius: 11, padding: 12 }}>
              <p style={labelStyle}>Criada por</p>
              <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginTop: 6 }}>
                {selectedReservation.reservation.created_by_avatar ? <img src={selectedReservation.reservation.created_by_avatar} alt="" style={{ width: 30, height: 30, borderRadius: '50%', objectFit: 'cover' }} /> : <span style={{ width: 30, height: 30, borderRadius: '50%', display: 'grid', placeItems: 'center', background: 'var(--accent-soft)', fontWeight: 800 }}>{(selectedReservation.reservation.created_by_name || 'U').slice(0, 1).toUpperCase()}</span>}
                <div><p style={{ fontSize: 12, fontWeight: 750 }}>{selectedReservation.reservation.created_by_name || 'Usuário não identificado'}</p><p style={{ fontSize: 10, color: 'var(--text-muted)' }}>{new Date(selectedReservation.reservation.created_at).toLocaleString('pt-BR')}</p></div>
              </div>
              <p style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 8 }}>Última atualização: {new Date(selectedReservation.reservation.updated_at).toLocaleString('pt-BR')}</p>
            </div>
            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 14 }}>
              <h3 style={{ fontSize: 14, fontWeight: 800, marginBottom: 9 }}>Histórico e decisões</h3>
              {auditLoading[selectedReservation.id] ? <p style={{ fontSize: 11, color: 'var(--text-muted)' }}>Carregando histórico…</p>
                : (auditByReservation[selectedReservation.id] || []).length === 0 ? <p style={{ fontSize: 11, color: 'var(--text-muted)' }}>Nenhuma alteração disponível ou histórico restrito pelas permissões desta unidade.</p>
                  : <div style={{ display: 'grid', gap: 10 }}>
                    {(auditByReservation[selectedReservation.id] || []).map((entry) => {
                      const changedFields = entry.before_data ? Object.keys(entry.after_data).filter((key) => JSON.stringify(entry.before_data?.[key]) !== JSON.stringify(entry.after_data[key])).map((key) => AUDIT_FIELD_LABELS[key] || key) : []
                      const decision = entry.before_data?.status === 'pendente' ? entry.after_data.status === 'ativa' ? 'aprovou a solicitação' : entry.after_data.status === 'rejeitada' ? 'rejeitou a solicitação' : null : null
                      const action = decision || (entry.action === 'created' ? 'criou a reserva' : entry.action === 'cancelled' ? 'cancelou a reserva' : entry.action === 'completed' ? 'concluiu a reserva' : 'alterou a reserva')
                      return <div key={entry.id} style={{ display: 'flex', gap: 9, borderBottom: '1px solid var(--border)', paddingBottom: 9 }}>
                        {entry.actor_avatar ? <img src={entry.actor_avatar} alt="" style={{ width: 26, height: 26, borderRadius: '50%', objectFit: 'cover' }} /> : <span style={{ width: 26, height: 26, borderRadius: '50%', display: 'grid', placeItems: 'center', background: 'var(--accent-soft)', fontSize: 10, fontWeight: 800 }}>{entry.actor_name.slice(0, 1).toUpperCase()}</span>}
                        <div><p style={{ fontSize: 11 }}><strong>{entry.actor_name}</strong> {action}</p><p style={{ fontSize: 10, color: 'var(--text-muted)' }}>{new Date(entry.created_at).toLocaleString('pt-BR')}</p>{changedFields.length > 0 && <p style={{ fontSize: 10, color: 'var(--text-secondary)' }}>Campos alterados: {changedFields.join(', ')}</p>}</div>
                      </div>
                    })}
                  </div>}
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 20, borderTop: '1px solid var(--border)', paddingTop: 14 }}>
            {canEditReservation(selectedReservation) && <button type="button" onClick={() => { const item = selectedReservation; setSelectedReservation(null); openEdit(item) }} style={{ ...smallButton, flex: 1, minHeight: 42, background: 'var(--accent)', borderColor: 'var(--accent)', color: '#fff' }}>Editar reserva</button>}
            {canManage && selectedReservation.reservation.status === 'pendente' && <>
              <button type="button" disabled={saving} onClick={async () => { await decideReservation(selectedReservation.id, true); setSelectedReservation(null) }} style={{ ...smallButton, flex: 1, minHeight: 42, color: '#15803d' }}>Aprovar</button>
              <button type="button" disabled={saving} onClick={async () => { await decideReservation(selectedReservation.id, false); setSelectedReservation(null) }} style={{ ...smallButton, flex: 1, minHeight: 42, color: '#b91c1c' }}>Rejeitar</button>
            </>}
            <button type="button" onClick={() => setSelectedReservation(null)} style={{ ...smallButton, flex: 1, minHeight: 42 }}>Fechar</button>
          </div>
        </section>
      </div>}

      {formOpen && <div role="presentation" onClick={() => setFormOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 250, background: 'rgba(8, 12, 24, .58)', display: 'flex', justifyContent: 'flex-end' }}>
        <section role="dialog" aria-modal="true" aria-labelledby="agenda-form-title" onClick={(event) => event.stopPropagation()} style={{ width: 'min(540px, 100%)', height: '100%', overflowY: 'auto', background: 'var(--bg-card)', borderLeft: '1px solid var(--border)', boxShadow: 'var(--shadow-elevated)', padding: '24px' }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 20 }}>
            <div><p style={{ color: 'var(--accent)', fontSize: 10, fontWeight: 800, letterSpacing: '.1em', textTransform: 'uppercase' }}>ReservaLab · {editingId ? 'Edição' : 'Nova reserva'}</p><h2 id="agenda-form-title" style={{ fontSize: 22, fontWeight: 800, marginTop: 4 }}>{editingId ? 'Editar reserva' : 'Nova reserva'}</h2><p style={{ color: 'var(--text-muted)', fontSize: 12, marginTop: 4 }}>Preencha os dados da atividade e selecione os laboratórios.</p></div>
            <button type="button" aria-label="Fechar formulário" onClick={() => setFormOpen(false)} style={iconButton}><X size={17} /></button>
          </div>
          <form onSubmit={submitReservation} style={{ display: 'flex', flexDirection: 'column', gap: 15 }}>
            <div><label style={labelStyle} htmlFor="agenda-professor">Professor / responsável pela atividade *</label><input id="agenda-professor" required value={form.professor} onChange={(event) => setForm((current) => ({ ...current, professor: event.target.value }))} placeholder="Nome de quem solicitou o laboratório" style={fieldStyle} /></div>
            <div><label style={labelStyle} htmlFor="agenda-subject">Assunto da reserva *</label><input id="agenda-subject" required value={form.subject} onChange={(event) => setForm((current) => ({ ...current, subject: event.target.value }))} placeholder="Ex.: Aula prática de programação" style={fieldStyle} /></div>
            <div><label style={labelStyle} htmlFor="agenda-description">Descrição / finalidade *</label><textarea id="agenda-description" required rows={3} value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} placeholder="Descreva a atividade que será realizada..." style={{ ...fieldStyle, resize: 'vertical' }} /></div>
            <div>
              <span style={labelStyle}>Laboratórios solicitados *</span>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 9 }}>
                {availableLabs.map((lab) => {
                  const selected = selectedLabs.includes(lab)
                  return <button key={lab} type="button" aria-pressed={selected} onClick={() => toggleSelectedLab(lab)} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: 12, borderRadius: 10, border: `1px solid ${selected ? 'var(--accent)' : 'var(--border)'}`, background: selected ? 'var(--accent-soft)' : 'var(--bg-input)', color: 'var(--text-primary)', textAlign: 'left', cursor: 'pointer' }}><span style={{ width: 18, height: 18, borderRadius: 5, border: `1px solid ${selected ? 'var(--accent)' : 'var(--text-muted)'}`, background: selected ? 'var(--accent)' : 'transparent', color: '#fff', display: 'grid', placeItems: 'center' }}>{selected ? <Check size={13} /> : null}</span><span style={{ fontSize: 12, fontWeight: 700 }}>{labLabel(lab)}</span></button>
                })}
              </div>
              <p style={{ color: 'var(--text-muted)', fontSize: 10, marginTop: 6 }}>Selecione os dois para reservar os laboratórios em conjunto no mesmo período.</p>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div><label style={labelStyle} htmlFor="agenda-date">Data *</label><input id="agenda-date" type="date" min={editingId ? undefined : dateInputValue(new Date())} required value={form.date} onChange={(event) => { setSuggestedSlots([]); setWaitlistPayload(null); setRecurrenceUntil(''); setForm((current) => ({ ...current, date: event.target.value })) }} style={fieldStyle} /></div>
              <div><label style={labelStyle} htmlFor="agenda-students">Quantidade de alunos</label><input id="agenda-students" type="number" min="0" value={form.students} onChange={(event) => setForm((current) => ({ ...current, students: event.target.value }))} placeholder="Ex.: 30" style={fieldStyle} /></div>
              <div><label style={labelStyle} htmlFor="agenda-start">Horário inicial *</label><input id="agenda-start" type="time" min="07:00" max="19:59" required value={form.start} onChange={(event) => { setSuggestedSlots([]); setWaitlistPayload(null); setForm((current) => ({ ...current, start: event.target.value })) }} style={fieldStyle} /></div>
              <div><label style={labelStyle} htmlFor="agenda-end">Horário final *</label><input id="agenda-end" type="time" min={form.start || "07:00"} max="20:00" required value={form.end} onChange={(event) => { setSuggestedSlots([]); setWaitlistPayload(null); setForm((current) => ({ ...current, end: event.target.value })) }} style={fieldStyle} /></div>
            </div>
            {!editingId && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, padding: 12, border: '1px solid var(--border)', borderRadius: 10 }}>
                <div>
                  <label style={labelStyle} htmlFor="agenda-recurrence">Repetição</label>
                  <select id="agenda-recurrence" value={recurrenceFrequency} onChange={(event) => {
                    const value = event.target.value as 'none' | 'weekly' | 'biweekly'
                    setRecurrenceFrequency(value)
                    if (value !== 'none' && !recurrenceUntil) {
                      const [year, month, day] = form.date.split('-').map(Number)
                      setRecurrenceUntil(dateInputValue(addDays(new Date(year, month - 1, day), 28)))
                    }
                  }} style={fieldStyle}>
                    <option value="none">Não repetir</option>
                    <option value="weekly">Toda semana</option>
                    <option value="biweekly">A cada 2 semanas</option>
                  </select>
                </div>
                {recurrenceFrequency !== 'none' && <div>
                  <label style={labelStyle} htmlFor="agenda-recurrence-until">Repetir até</label>
                  <input id="agenda-recurrence-until" type="date" min={form.date} max={(() => { const [y, m, d] = form.date.split('-').map(Number); return dateInputValue(addDays(new Date(y, m - 1, d), 183)) })()} value={recurrenceUntil} onChange={(event) => setRecurrenceUntil(event.target.value)} style={fieldStyle} />
                </div>}
                {recurrenceFrequency !== 'none' && <p style={{ gridColumn: '1 / -1', color: 'var(--text-muted)', fontSize: 10 }}>Todas as ocorrências são validadas e criadas juntas. Se uma delas conflitar, nenhuma será salva. Limite de 6 meses.</p>}
              </div>
            )}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" disabled={suggestingSlots} onClick={() => void suggestSlots()} style={smallButton}>{suggestingSlots ? 'Consultando…' : 'Sugerir horários livres'}</button>
              {suggestedSlots.map((slot) => <button key={slot.start} type="button" onClick={() => { setForm((current) => ({ ...current, start: slot.start, end: slot.end })); setSuggestedSlots([]) }} style={{ ...smallButton, color: 'var(--accent)' }}>{slot.start}–{slot.end}</button>)}
            </div>
            <div><label style={labelStyle} htmlFor="agenda-observations">Observações adicionais</label><textarea id="agenda-observations" rows={2} value={form.observations} onChange={(event) => setForm((current) => ({ ...current, observations: event.target.value }))} placeholder="Equipamentos, necessidades ou orientações..." style={{ ...fieldStyle, resize: 'vertical' }} /></div>
            <div style={{ border: '1px solid var(--border)', borderRadius: 11, padding: 12, background: 'var(--bg-input)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 750 }}><Users size={15} color="var(--accent)" /> Registro automático</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 10 }}>
                <div><p style={{ fontSize: 10, color: 'var(--text-muted)' }}>Criado por</p><p style={{ fontSize: 12, fontWeight: 650 }}>{user?.email || 'Conta autenticada'}</p></div>
                <div><p style={{ fontSize: 10, color: 'var(--text-muted)' }}>Workspace</p><p style={{ fontSize: 12, fontWeight: 650 }}>{activeWorkspace}</p></div>
              </div>
            </div>
            {feedback && <p role="status" style={{ borderRadius: 9, padding: 10, background: 'var(--accent-soft)', color: 'var(--text-primary)', fontSize: 12 }}>{feedback}</p>}
            {waitlistPayload && <button type="button" disabled={saving} onClick={() => void joinWaitlist()} style={{ ...smallButton, width: '100%', minHeight: 40, color: 'var(--accent)' }}>Entrar na lista de espera para este horário</button>}
            <div style={{ display: 'flex', alignItems: 'center', gap: 9, paddingTop: 4 }}>
              {editingId && canManage && <button type="button" disabled={saving} onClick={() => void cancelReservation()} style={{ ...smallButton, flex: 1, minHeight: 42, color: '#dc2626' }}>Cancelar reserva</button>}
              <button type="button" disabled={saving} onClick={() => setFormOpen(false)} style={{ ...smallButton, flex: 1, minHeight: 42 }}>Fechar</button>
              <button type="submit" disabled={saving || (editingId !== null && !canManage)} style={{ flex: 1, minHeight: 42, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 7, border: 0, borderRadius: 10, background: 'var(--accent)', color: '#fff', fontWeight: 750, cursor: 'pointer', opacity: saving ? .6 : 1 }}><Check size={15} /> {saving ? 'Salvando…' : editingId ? 'Salvar alterações' : 'Criar reserva'}</button>
            </div>
            <p style={{ color: 'var(--text-muted)', fontSize: 10, lineHeight: 1.5 }}>O Supabase valida as permissões novamente e bloqueia conflitos no banco, inclusive reservas conjuntas dos dois laboratórios.</p>
          </form>
        </section>
      </div>}

      {maintenanceOpen && <div role="presentation" onClick={() => setMaintenanceOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 260, background: 'rgba(8, 12, 24, .58)', display: 'flex', justifyContent: 'flex-end' }}>
        <section role="dialog" aria-modal="true" aria-labelledby="maintenance-title" onClick={(event) => event.stopPropagation()} style={{ width: 'min(520px, 100%)', height: '100%', overflowY: 'auto', background: 'var(--bg-card)', borderLeft: '1px solid var(--border)', boxShadow: 'var(--shadow-elevated)', padding: 24 }}>
          <p style={{ color: 'var(--accent)', fontSize: 10, fontWeight: 800, letterSpacing: '.1em', textTransform: 'uppercase' }}>ReservaLab · Gestão</p>
          <h2 id="maintenance-title" style={{ fontSize: 22, fontWeight: 800, marginTop: 4 }}>Bloqueio de manutenção</h2>
          <p style={{ color: 'var(--text-muted)', fontSize: 12, marginTop: 5 }}>O banco impede novas solicitações nos períodos bloqueados. Reservas existentes são verificadas antes de salvar.</p>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 20 }}>
            <div><label style={labelStyle} htmlFor="maintenance-start-date">Data inicial</label><input id="maintenance-start-date" type="date" value={maintenanceForm.starts_on} onChange={(event) => setMaintenanceForm((current) => ({ ...current, starts_on: event.target.value, ends_on: event.target.value }))} style={fieldStyle} /></div>
            <div><label style={labelStyle} htmlFor="maintenance-end-date">Data final</label><input id="maintenance-end-date" type="date" min={maintenanceForm.starts_on} value={maintenanceForm.ends_on} onChange={(event) => setMaintenanceForm((current) => ({ ...current, ends_on: event.target.value }))} style={fieldStyle} /></div>
            <div><label style={labelStyle} htmlFor="maintenance-start-time">Horário inicial</label><input id="maintenance-start-time" type="time" min="07:00" max="19:59" value={maintenanceForm.horario_inicio} onChange={(event) => setMaintenanceForm((current) => ({ ...current, horario_inicio: event.target.value }))} style={fieldStyle} /></div>
            <div><label style={labelStyle} htmlFor="maintenance-end-time">Horário final</label><input id="maintenance-end-time" type="time" min={maintenanceForm.horario_inicio} max="20:00" value={maintenanceForm.horario_fim} onChange={(event) => setMaintenanceForm((current) => ({ ...current, horario_fim: event.target.value }))} style={fieldStyle} /></div>
          </div>

          <div style={{ marginTop: 16 }}>
            <p style={labelStyle}>Laboratórios afetados</p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
              {availableLabs.map((lab) => <button key={lab} type="button" onClick={() => setMaintenanceForm((current) => ({ ...current, labs: current.labs.includes(lab) ? current.labs.filter((item) => item !== lab) : [...current.labs, lab] }))} style={{ ...smallButton, borderColor: maintenanceForm.labs.includes(lab) ? 'var(--accent)' : 'var(--border)', background: maintenanceForm.labs.includes(lab) ? 'var(--accent-soft)' : 'transparent' }}>{labLabel(lab)}</button>)}
            </div>
          </div>

          <div style={{ marginTop: 16 }}>
            <p style={labelStyle}>Repetir em dias da semana (opcional)</p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((day, index) => <button key={day} type="button" onClick={() => toggleMaintenanceDay(index)} style={{ ...smallButton, borderColor: maintenanceForm.repeat_days.includes(index) ? 'var(--accent)' : 'var(--border)', background: maintenanceForm.repeat_days.includes(index) ? 'var(--accent-soft)' : 'transparent' }}>{day}</button>)}
            </div>
            {maintenanceForm.repeat_days.length > 0 && <div style={{ marginTop: 10 }}>
              <label style={labelStyle} htmlFor="maintenance-repeat-until">Repetir até</label>
              <input id="maintenance-repeat-until" type="date" min={maintenanceForm.starts_on} value={maintenanceForm.repeat_until} onChange={(event) => setMaintenanceForm((current) => ({ ...current, repeat_until: event.target.value }))} style={fieldStyle} />
            </div>}
          </div>

          <div style={{ marginTop: 16 }}><label style={labelStyle} htmlFor="maintenance-reason">Motivo *</label><textarea id="maintenance-reason" rows={3} value={maintenanceForm.reason} onChange={(event) => setMaintenanceForm((current) => ({ ...current, reason: event.target.value }))} placeholder="Ex.: manutenção elétrica, atualização de equipamentos..." style={{ ...fieldStyle, resize: 'vertical' }} /></div>

          <div style={{ marginTop: 20, borderTop: '1px solid var(--border)', paddingTop: 14 }}>
            <h3 style={{ fontSize: 13, fontWeight: 800, marginBottom: 8 }}>Histórico de manutenção</h3>
            {maintenanceAudit.length === 0
              ? <p style={{ fontSize: 10, color: 'var(--text-muted)' }}>Nenhuma ação registrada nesta unidade.</p>
              : <div style={{ display: 'grid', gap: 7 }}>
                {maintenanceAudit.map((entry) => {
                  const action = entry.action === 'created' ? 'criou o bloqueio' : entry.action === 'cancelled' ? 'cancelou o bloqueio' : 'alterou o bloqueio'
                  const snapshot = entry.after_data
                  const date = String(snapshot.starts_on || '')
                  const time = String(snapshot.horario_inicio || '').slice(0, 5) + '–' + String(snapshot.horario_fim || '').slice(0, 5)
                  const labs = Array.isArray(snapshot.labs) ? snapshot.labs.join(', ') : ''
                  const blockFieldLabels: Record<string, string> = {
                    starts_on: 'data inicial', ends_on: 'data final', repeat_until: 'fim da recorrência',
                    repeat_days: 'dias recorrentes', horario_inicio: 'horário inicial', horario_fim: 'horário final',
                    labs: 'laboratórios', reason: 'motivo', status: 'status',
                  }
                  const changedFields = entry.before_data
                    ? Object.keys(snapshot).filter((key) => JSON.stringify(entry.before_data?.[key]) !== JSON.stringify(snapshot[key]))
                      .map((key) => blockFieldLabels[key] || key)
                    : []
                  return <div key={entry.id} style={{ border: '1px solid var(--border)', borderRadius: 9, padding: 9 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                      {entry.actor_avatar
                        ? <img src={entry.actor_avatar} alt="" style={{ width: 24, height: 24, borderRadius: 99, objectFit: 'cover' }} />
                        : <span aria-hidden="true" style={{ width: 24, height: 24, borderRadius: 99, display: 'grid', placeItems: 'center', background: 'var(--accent-soft)', fontSize: 10 }}>U</span>}
                      <div>
                        <p style={{ fontSize: 10, fontWeight: 750 }}>{entry.actor_name} {action}</p>
                        <p style={{ fontSize: 9, color: 'var(--text-muted)' }}>{new Date(entry.created_at).toLocaleString('pt-BR')}</p>
                      </div>
                    </div>
                    <p style={{ marginTop: 6, fontSize: 10, color: 'var(--text-muted)' }}>{String(snapshot.reason || '')} · {date} · {time} · {labs}</p>
                    {changedFields.length > 0 && <p style={{ marginTop: 4, fontSize: 9, color: 'var(--text-muted)' }}>Alterou: {changedFields.join(', ')}</p>}
                  </div>
                })}
              </div>}
          </div>

          {maintenanceBlocks.length > 0 && <div style={{ marginTop: 20 }}>
            <h3 style={{ fontSize: 13, fontWeight: 800, marginBottom: 8 }}>Bloqueios ativos nesta semana</h3>
            <div style={{ display: 'grid', gap: 7 }}>
              {maintenanceBlocks.map((block) => <div key={block.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, border: '1px solid var(--border)', borderRadius: 9, padding: 9 }}>
                <div><p style={{ fontSize: 11, fontWeight: 750 }}>{block.reason}</p><p style={{ fontSize: 10, color: 'var(--text-muted)' }}>{block.starts_on} · {block.horario_inicio.slice(0, 5)}–{block.horario_fim.slice(0, 5)} · {block.labs.join(', ')}</p></div>
                <button type="button" disabled={maintenanceSaving} onClick={() => void removeMaintenanceBlock(block.id)} style={{ ...smallButton, color: '#dc2626' }}>Cancelar</button>
              </div>)}
            </div>
          </div>}

          {feedback && <p role="status" style={{ marginTop: 14, borderRadius: 9, padding: 10, background: 'var(--accent-soft)', color: 'var(--text-primary)', fontSize: 12 }}>{feedback}</p>}
          <div style={{ display: 'flex', gap: 8, marginTop: 18 }}>
            <button type="button" onClick={() => setMaintenanceOpen(false)} style={{ ...smallButton, flex: 1, minHeight: 42 }}>Fechar</button>
            <button type="button" disabled={maintenanceSaving || maintenanceForm.labs.length === 0 || maintenanceForm.reason.trim().length < 3} onClick={() => void submitMaintenanceBlock()} style={{ ...smallButton, flex: 1, minHeight: 42, background: 'var(--accent)', color: '#fff', borderColor: 'var(--accent)' }}>{maintenanceSaving ? 'Salvando…' : 'Criar bloqueio'}</button>
          </div>
        </section>
      </div>}
    </div>
  )
}

const iconButton = {
  width: 34, height: 34, display: 'inline-grid', placeItems: 'center',
  border: '1px solid var(--border)', borderRadius: 9, background: 'var(--bg-input)',
  color: 'var(--text-secondary)', cursor: 'pointer',
} as const

const smallButton = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5,
  minHeight: 30, padding: '6px 10px', border: '1px solid var(--border)',
  borderRadius: 8, background: 'transparent', color: 'var(--text-secondary)',
  fontSize: 11, fontWeight: 700, cursor: 'pointer',
} as const
