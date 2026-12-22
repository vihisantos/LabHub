import { useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  ArrowLeft, ArrowRight, CalendarDays, Check,
  Info, Plus, Users, X,
} from 'lucide-react'
import { useWorkspace } from '../../../core/workspaces/WorkspaceContext'
import { useAuth } from '../../../core/auth/AuthContext'
import { membershipService } from '../../../core/memberships/service'
import { fetchLabReservations, createLabReservation, updateLabReservation, cancelLabReservation, type LabReservation, type LabReservationInput, type LabId } from '../services/labReservations'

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

const HOUR_START = 7
const HOUR_END = 20
const HOUR_HEIGHT = 68
const WEEKDAYS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']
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

function startOfWeek(date: Date) {
  const value = new Date(date)
  value.setHours(0, 0, 0, 0)
  value.setDate(value.getDate() - ((value.getDay() + 6) % 7))
  return value
}

function addDays(date: Date, days: number) {
  const value = new Date(date)
  value.setDate(value.getDate() + days)
  return value
}

function formatDate(date: Date, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat('pt-BR', options).format(date)
}

function dateInputValue(date: Date) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function AgendaView() {
  const { workspace } = useWorkspace()
  const { user } = useAuth()
  const [reservations, setReservations] = useState<AgendaEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [canReserve, setCanReserve] = useState(false)
  const [canManage, setCanManage] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [week, setWeek] = useState(() => startOfWeek(new Date()))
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

  const days = useMemo(() => WEEKDAYS.map((label, index) => ({
    label,
    date: addDays(week, index),
  })), [week])

  const events = useMemo(() => reservations.filter((event) => event.labs.some((lab) => visibleLabs.includes(lab))), [reservations, visibleLabs])

  const weekLabel = `${formatDate(week, { day: '2-digit', month: 'short' })} – ${formatDate(addDays(week, 6), { day: '2-digit', month: 'short', year: 'numeric' })}`
  const activeWorkspace = workspace?.name || workspace?.slug || 'Workspace ativo'


  useEffect(() => {
    let active = true
    if (!workspace?.id) {
      setReservations([])
      setLoading(false)
      setLoadError('Selecione uma unidade para consultar a agenda.')
      return
    }
    setLoading(true)
    setLoadError('')
    fetchLabReservations(workspace.id, dateInputValue(week), dateInputValue(addDays(week, 6)))
      .then((rows) => {
        if (!active) return
        setReservations(rows.filter((row) => row.status === 'ativa').map((row) => {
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
        }))
      })
      .catch((error) => {
        console.error('Erro ao carregar agenda de laboratórios:', error)
        if (active) {
          setLoadError('Não foi possível carregar as reservas desta unidade. Verifique conexão e permissões.')
          setReservations([])
        }
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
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
    setEditingId(null)
    setForm({ professor: '', subject: '', description: '', date: dateInputValue(new Date()), start: '08:00', end: '10:00', students: '', observations: '' })
    setSelectedLabs(['LAB01'])
    setFeedback('')
    setFormOpen(true)
  }

  const openEdit = (item: AgendaEvent) => {
    if (!canManage) return
    const r = item.reservation
    setEditingId(r.id)
    setForm({
      professor: r.professor, subject: r.assunto, description: r.finalidade,
      date: r.data.slice(0, 10), start: r.horario_inicio.slice(0, 5),
      end: r.horario_fim.slice(0, 5), students: r.alunos == null ? '' : String(r.alunos),
      observations: r.observacoes || '',
    })
    setSelectedLabs([...r.labs])
    setFeedback('')
    setFormOpen(true)
  }

  const reloadReservations = async () => {
    if (!workspace?.id) return
    const rows = await fetchLabReservations(workspace.id, dateInputValue(week), dateInputValue(addDays(week, 6)))
    setReservations(rows.filter((row) => row.status === 'ativa').map((row) => {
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
    if (!workspace?.id || !canReserve) { setFeedback('Seu perfil não tem permissão para criar reservas nesta unidade.'); return }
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
      if (editingId) await updateLabReservation(workspace.id, editingId, payload)
      else await createLabReservation(workspace.id, payload)
      await reloadReservations()
      setFormOpen(false)
      setEditingId(null)
      setFeedback('Reserva salva com sucesso.')
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setFeedback(message.includes('lab_reservation_conflict')
        ? 'Conflito de horário: um dos laboratórios selecionados já está reservado nesse período.'
        : 'Não foi possível salvar. Verifique os dados e suas permissões.')
    } finally { setSaving(false) }
  }

  const cancelReservation = async () => {
    if (!workspace?.id || !editingId || !canManage) return
    setSaving(true)
    try {
      await cancelLabReservation(workspace.id, editingId)
      await reloadReservations()
      setFormOpen(false)
      setEditingId(null)
      setFeedback('Reserva cancelada.')
    } catch {
      setFeedback('Não foi possível cancelar a reserva. Verifique sua permissão.')
    } finally { setSaving(false) }
  }


  useEffect(() => {
    let active = true
    if (!workspace?.id) {
      setReservations([])
      setLoading(false)
      setLoadError('Selecione uma unidade para consultar a agenda.')
      return
    }
    setLoading(true)
    setLoadError('')
    fetchLabReservations(workspace.id, dateInputValue(week), dateInputValue(addDays(week, 6)))
      .then((rows) => {
        if (!active) return
        setReservations(rows.filter((row) => row.status === 'ativa').map((row) => {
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
        }))
      })
      .catch((error) => {
        console.error('Erro ao carregar agenda de laboratórios:', error)
        if (active) {
          setLoadError('Não foi possível carregar as reservas desta unidade. Verifique conexão e permissões.')
          setReservations([])
        }
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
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
    setEditingId(null)
    setForm({ professor: '', subject: '', description: '', date: dateInputValue(new Date()), start: '08:00', end: '10:00', students: '', observations: '' })
    setSelectedLabs(['LAB01'])
    setFeedback('')
    setFormOpen(true)
  }

  const openEdit = (item: AgendaEvent) => {
    if (!canManage) return
    const r = item.reservation
    setEditingId(r.id)
    setForm({
      professor: r.professor, subject: r.assunto, description: r.finalidade,
      date: r.data.slice(0, 10), start: r.horario_inicio.slice(0, 5),
      end: r.horario_fim.slice(0, 5), students: r.alunos == null ? '' : String(r.alunos),
      observations: r.observacoes || '',
    })
    setSelectedLabs([...r.labs])
    setFeedback('')
    setFormOpen(true)
  }

  const reloadReservations = async () => {
    if (!workspace?.id) return
    const rows = await fetchLabReservations(workspace.id, dateInputValue(week), dateInputValue(addDays(week, 6)))
    setReservations(rows.filter((row) => row.status === 'ativa').map((row) => {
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
    if (!workspace?.id || !canReserve) { setFeedback('Seu perfil não tem permissão para criar reservas nesta unidade.'); return }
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
      if (editingId) await updateLabReservation(workspace.id, editingId, payload)
      else await createLabReservation(workspace.id, payload)
      await reloadReservations()
      setFormOpen(false)
      setEditingId(null)
      setFeedback('Reserva salva com sucesso.')
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setFeedback(message.includes('lab_reservation_conflict')
        ? 'Conflito de horário: um dos laboratórios selecionados já está reservado nesse período.'
        : 'Não foi possível salvar. Verifique os dados e suas permissões.')
    } finally { setSaving(false) }
  }

  const cancelReservation = async () => {
    if (!workspace?.id || !editingId || !canManage) return
    setSaving(true)
    try {
      await cancelLabReservation(workspace.id, editingId)
      await reloadReservations()
      setFormOpen(false)
      setEditingId(null)
      setFeedback('Reserva cancelada.')
    } catch {
      setFeedback('Não foi possível cancelar a reserva. Verifique sua permissão.')
    } finally { setSaving(false) }
  }

  const toggleLab = (lab: LabId) => {
    setVisibleLabs((current) => current.includes(lab)
      ? current.filter((item) => item !== lab)
      : [...current, lab])
  }

  const toggleSelectedLab = (lab: LabId) => {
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
        {canReserve && <button type="button" onClick={openForm} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, border: 0, borderRadius: 11, padding: '11px 16px', background: 'var(--accent)', color: '#fff', fontWeight: 700, fontSize: 13, cursor: 'pointer', boxShadow: '0 5px 16px var(--accent-ring)' }}>
          <Plus size={17} /> Adicionar reserva
        </button>}
      </div>

      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '11px 13px', border: '1px solid var(--border)', borderRadius: 12, background: 'var(--bg-card)', marginBottom: 18 }}>
        <Info size={16} color="var(--accent)" style={{ flexShrink: 0, marginTop: 1 }} />
        <p style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--text-secondary)' }}>
          {loading ? 'Carregando reservas do Supabase…' : loadError || (reservations.length === 0 ? 'Nenhuma reserva ativa nesta semana. Clique em um horário livre para iniciar uma solicitação.' : reservations.length + ' reserva(s) ativa(s) nesta semana.')}
        </p>
      </div>

      <section style={{ border: '1px solid var(--border)', borderRadius: 16, background: 'var(--bg-card)', overflow: 'hidden', boxShadow: 'var(--shadow-card)' }}>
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
            {(['LAB01', 'LAB02'] as LabId[]).map((lab) => {
              const active = visibleLabs.includes(lab)
              return <button key={lab} type="button" aria-pressed={active} onClick={() => toggleLab(lab)} style={{ ...smallButton, borderColor: active ? 'var(--accent)' : 'var(--border)', background: active ? 'var(--accent-soft)' : 'transparent', color: active ? 'var(--text-primary)' : 'var(--text-muted)' }}>{active ? <Check size={13} /> : null} {lab === 'LAB01' ? 'Lab 1' : 'Lab 2'}</button>
            })}
          </div>
        </div>

        <div style={{ overflowX: 'auto' }}>
          <div style={{ minWidth: 900 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '58px repeat(7, minmax(110px, 1fr))', borderBottom: '1px solid var(--border)' }}>
              <div />
              {days.map(({ label, date }) => {
                const today = dateInputValue(date) === dateInputValue(new Date())
                return <div key={label} style={{ padding: '12px 5px', textAlign: 'center', borderLeft: '1px solid var(--border)', background: today ? 'var(--accent-soft)' : 'transparent' }}>
                  <div style={{ color: today ? 'var(--accent)' : 'var(--text-muted)', fontSize: 10, fontWeight: 750, textTransform: 'uppercase' }}>{label}</div>
                  <div style={{ marginTop: 3, fontSize: 18, fontWeight: 750 }}>{formatDate(date, { day: '2-digit' })}</div>
                </div>
              })}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '58px repeat(7, minmax(110px, 1fr))', maxHeight: 690, overflowY: 'auto' }}>
              <div>
                {Array.from({ length: HOUR_END - HOUR_START }, (_, index) => HOUR_START + index).map((hour) => <div key={hour} style={{ height: HOUR_HEIGHT, boxSizing: 'border-box', padding: '5px 7px 0 0', textAlign: 'right', color: 'var(--text-muted)', fontSize: 10, borderBottom: '1px solid var(--border)' }}>{String(hour).padStart(2, '0')}:00</div>)}
              </div>
              {days.map(({ date, label }) => {
                const dayEvents = events.filter((event) => dateInputValue(event.date) === dateInputValue(date))
                return <div key={label} style={{ position: 'relative', borderLeft: '1px solid var(--border)', background: dateInputValue(date) === dateInputValue(new Date()) ? 'color-mix(in srgb, var(--accent-soft) 25%, transparent)' : 'transparent' }}>
                  {Array.from({ length: HOUR_END - HOUR_START }, (_, index) => <button key={index} type="button" aria-label={`Criar reserva às ${HOUR_START + index}:00 em ${label}`} onClick={() => { if (!canReserve) return; openForm(); setForm((current) => ({ ...current, date: dateInputValue(date), start: String(HOUR_START + index).padStart(2, '0') + ':00', end: String(HOUR_START + index + 1).padStart(2, '0') + ':00' })) }} disabled={!canReserve} style={{ display: 'block', width: '100%', height: HOUR_HEIGHT, border: 0, borderBottom: '1px solid var(--border)', background: 'transparent', cursor: 'pointer' }} />)}
                  {dayEvents.map((item) => {
                    const top = (item.start - HOUR_START) * HOUR_HEIGHT + 3
                    const height = item.duration * HOUR_HEIGHT - 6
                    const combined = item.labs.length > 1
                    return <button key={item.id} type="button" disabled={!canManage} onClick={() => openEdit(item)} title={item.title + ' · ' + item.professor} style={{ position: 'absolute', top, left: 4, right: 4, height, overflow: 'hidden', borderRadius: 8, padding: '7px 8px', boxSizing: 'border-box', background: combined ? 'color-mix(in srgb, #8b5cf6 16%, var(--bg-card))' : item.labs[0] === 'LAB01' ? 'color-mix(in srgb, var(--accent) 16%, var(--bg-card))' : 'color-mix(in srgb, #0ea5e9 16%, var(--bg-card))', border: 0, borderLeft: '3px solid ' + (combined ? '#8b5cf6' : item.labs[0] === 'LAB01' ? 'var(--accent)' : '#0ea5e9'), textAlign: 'left', cursor: canManage ? 'pointer' : 'default', color: 'var(--text-primary)' }}>
                      <div style={{ fontSize: 10, fontWeight: 800, marginBottom: 3 }}>{String(Math.floor(item.start)).padStart(2, '0')}:{item.start % 1 ? '30' : '00'} – {String(Math.floor(item.start + item.duration)).padStart(2, '0')}:{(item.start + item.duration) % 1 ? '30' : '00'}</div>
                      <div style={{ fontSize: 11, fontWeight: 750, lineHeight: 1.25 }}>{item.title}</div>
                      <div style={{ fontSize: 10, color: 'var(--text-secondary)', marginTop: 3 }}>{item.labs.map((lab) => lab === 'LAB01' ? 'Lab 1' : 'Lab 2').join(' + ')}</div>
                      <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>{item.professor}</div>
                    </button>
                  })}
                </div>
              })}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', padding: '12px 18px', borderTop: '1px solid var(--border)' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--text-muted)' }}><span style={{ width: 9, height: 9, borderRadius: 3, background: 'var(--accent)' }} /> Lab 1</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--text-muted)' }}><span style={{ width: 9, height: 9, borderRadius: 3, background: '#0ea5e9' }} /> Lab 2</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--text-muted)' }}><span style={{ width: 9, height: 9, borderRadius: 3, background: '#8b5cf6' }} /> Lab 1 + Lab 2</span>
          <span style={{ marginLeft: 'auto', fontSize: 10, color: 'var(--text-muted)' }}>Clique em um espaço livre para iniciar o formulário</span>
        </div>
      </section>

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
                {(['LAB01', 'LAB02'] as LabId[]).map((lab) => {
                  const selected = selectedLabs.includes(lab)
                  return <button key={lab} type="button" aria-pressed={selected} onClick={() => toggleSelectedLab(lab)} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: 12, borderRadius: 10, border: `1px solid ${selected ? 'var(--accent)' : 'var(--border)'}`, background: selected ? 'var(--accent-soft)' : 'var(--bg-input)', color: 'var(--text-primary)', textAlign: 'left', cursor: 'pointer' }}><span style={{ width: 18, height: 18, borderRadius: 5, border: `1px solid ${selected ? 'var(--accent)' : 'var(--text-muted)'}`, background: selected ? 'var(--accent)' : 'transparent', color: '#fff', display: 'grid', placeItems: 'center' }}>{selected ? <Check size={13} /> : null}</span><span style={{ fontSize: 12, fontWeight: 700 }}>{lab === 'LAB01' ? 'Laboratório 1' : 'Laboratório 2'}</span></button>
                })}
              </div>
              <p style={{ color: 'var(--text-muted)', fontSize: 10, marginTop: 6 }}>Selecione os dois para reservar os laboratórios em conjunto no mesmo período.</p>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div><label style={labelStyle} htmlFor="agenda-date">Data *</label><input id="agenda-date" type="date" required value={form.date} onChange={(event) => setForm((current) => ({ ...current, date: event.target.value }))} style={fieldStyle} /></div>
              <div><label style={labelStyle} htmlFor="agenda-students">Quantidade de alunos</label><input id="agenda-students" type="number" min="0" value={form.students} onChange={(event) => setForm((current) => ({ ...current, students: event.target.value }))} placeholder="Ex.: 30" style={fieldStyle} /></div>
              <div><label style={labelStyle} htmlFor="agenda-start">Horário inicial *</label><input id="agenda-start" type="time" required value={form.start} onChange={(event) => setForm((current) => ({ ...current, start: event.target.value }))} style={fieldStyle} /></div>
              <div><label style={labelStyle} htmlFor="agenda-end">Horário final *</label><input id="agenda-end" type="time" required value={form.end} onChange={(event) => setForm((current) => ({ ...current, end: event.target.value }))} style={fieldStyle} /></div>
            </div>
            <div><label style={labelStyle} htmlFor="agenda-observations">Observações adicionais</label><textarea id="agenda-observations" rows={2} value={form.observations} onChange={(event) => setForm((current) => ({ ...current, observations: event.target.value }))} placeholder="Equipamentos, necessidades ou orientações..." style={{ ...fieldStyle, resize: 'vertical' }} /></div>
            <div style={{ border: '1px solid var(--border)', borderRadius: 11, padding: 12, background: 'var(--bg-input)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 750 }}><Users size={15} color="var(--accent)" /> Registro automático</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 10 }}>
                <div><p style={{ fontSize: 10, color: 'var(--text-muted)' }}>Criado por</p><p style={{ fontSize: 12, fontWeight: 650 }}>Conta NSA conectada</p></div>
                <div><p style={{ fontSize: 10, color: 'var(--text-muted)' }}>Workspace</p><p style={{ fontSize: 12, fontWeight: 650 }}>{activeWorkspace}</p></div>
              </div>
            </div>
            {feedback && <p role="status" style={{ borderRadius: 9, padding: 10, background: 'var(--accent-soft)', color: 'var(--text-primary)', fontSize: 12 }}>{feedback}</p>}
            <div style={{ display: 'flex', alignItems: 'center', gap: 9, paddingTop: 4 }}>
              {editingId && canManage && <button type="button" disabled={saving} onClick={() => void cancelReservation()} style={{ ...smallButton, flex: 1, minHeight: 42, color: '#dc2626' }}>Cancelar reserva</button>}
              <button type="button" disabled={saving} onClick={() => setFormOpen(false)} style={{ ...smallButton, flex: 1, minHeight: 42 }}>Fechar</button>
              <button type="submit" disabled={saving || (editingId !== null && !canManage)} style={{ flex: 1, minHeight: 42, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 7, border: 0, borderRadius: 10, background: 'var(--accent)', color: '#fff', fontWeight: 750, cursor: 'pointer', opacity: saving ? .6 : 1 }}><Check size={15} /> {saving ? 'Salvando…' : editingId ? 'Salvar alterações' : 'Criar reserva'}</button>
            </div>
            <p style={{ color: 'var(--text-muted)', fontSize: 10, lineHeight: 1.5 }}>O Supabase valida as permissões novamente e bloqueia conflitos no banco, inclusive reservas conjuntas dos dois laboratórios.</p>
          </form>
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
