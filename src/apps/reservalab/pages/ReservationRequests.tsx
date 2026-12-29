import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Check, RefreshCw, X } from 'lucide-react'
import { useWorkspace } from '../../../core/workspaces/WorkspaceContext'
import { useAuth } from '../../../core/auth/AuthContext'
import { membershipService } from '../../../core/memberships/service'
import {
  decideLabReservation,
  decideLabReservationPublicRequest,
  fetchActiveLabReservationsOnDates,
  fetchLabReservationBlocks,
  fetchLabReservationPublicRequests,
  fetchPendingLabReservations,
  type LabReservation,
  type LabReservationBlock,
  type LabReservationPublicRequest,
} from '../services/labReservations'

function dateLabel(value: string) {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number)
  return new Date(year, month - 1, day).toLocaleDateString('pt-BR')
}

function minutes(value: string) {
  const [hours, mins] = value.slice(0, 5).split(':').map(Number)
  return hours * 60 + mins
}

function overlaps(
  date: string,
  start: string,
  end: string,
  labs: string[],
  reservations: LabReservation[],
  blocks: LabReservationBlock[],
  pendingInternal: LabReservation[],
  pendingPublic: LabReservationPublicRequest[],
  excludeId: string,
) {
  const startMinute = minutes(start)
  const endMinute = minutes(end)
  const reservationConflict = reservations.some((row) =>
    row.data.slice(0, 10) === date
    && row.labs.some((lab) => labs.includes(lab))
    && startMinute < minutes(row.horario_fim)
    && endMinute > minutes(row.horario_inicio),
  )
  const weekday = new Date(date + 'T12:00:00').getDay()
  const blockConflict = blocks.some((block) => {
    const blockEndDate = block.repeat_until || block.ends_on
    const appliesOnDate = date >= block.starts_on
      && date <= blockEndDate
      && (block.repeat_days.length === 0 || block.repeat_days.includes(weekday))
    return appliesOnDate
      && block.labs.some((lab) => labs.includes(lab))
      && startMinute < minutes(block.horario_fim)
      && endMinute > minutes(block.horario_inicio)
  })
  const pendingConflict = [...pendingInternal, ...pendingPublic].some((row) =>
    row.id !== excludeId
    && row.data.slice(0, 10) === date
    && row.labs.some((lab) => labs.includes(lab))
    && startMinute < minutes(row.horario_fim)
    && endMinute > minutes(row.horario_inicio),
  )
  return reservationConflict || pendingConflict || blockConflict
}

const cardStyle = {
  border: '1px solid var(--border)',
  borderRadius: 14,
  background: 'var(--bg-card)',
  padding: 16,
} as const

const buttonStyle = {
  border: '1px solid var(--border)',
  borderRadius: 9,
  padding: '8px 12px',
  background: 'var(--bg-input)',
  color: 'var(--text-primary)',
  font: 'inherit',
  fontSize: 12,
  fontWeight: 700,
  cursor: 'pointer',
} as const

export function ReservationRequestsView() {
  const { workspace } = useWorkspace()
  const { user } = useAuth()
  const [canManage, setCanManage] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState('')
  const [internalRequests, setInternalRequests] = useState<LabReservation[]>([])
  const [publicRequests, setPublicRequests] = useState<LabReservationPublicRequest[]>([])
  const [activeReservations, setActiveReservations] = useState<LabReservation[]>([])
  const [blocks, setBlocks] = useState<LabReservationBlock[]>([])

  useEffect(() => {
    let active = true
    if (!user || !workspace?.id) {
      setCanManage(false)
      return
    }
    membershipService.can(user, 'reservelab.lab.manage', workspace.id)
      .then((allowed) => { if (active) setCanManage(allowed) })
      .catch(() => { if (active) setCanManage(false) })
    return () => { active = false }
  }, [user, workspace?.id])

  const reload = useCallback(async () => {
    if (!workspace?.id || !canManage) return
    setLoading(true)
    setError('')
    try {
      const [internal, external] = await Promise.all([
        fetchPendingLabReservations(workspace.id),
        fetchLabReservationPublicRequests(workspace.id),
      ])
      const dates = [...new Set([
        ...internal.map((item) => item.data.slice(0, 10)),
        ...external.map((item) => item.data.slice(0, 10)),
      ])]
      let active: LabReservation[] = []
      let maintenance: LabReservationBlock[] = []
      if (dates.length) {
        const ordered = [...dates].sort()
        const [activeRows, blockRows] = await Promise.all([
          fetchActiveLabReservationsOnDates(workspace.id, dates),
          fetchLabReservationBlocks(workspace.id, ordered[0], ordered[ordered.length - 1]),
        ])
        active = activeRows
        maintenance = blockRows
      }
      setInternalRequests(internal)
      setPublicRequests(external)
      setActiveReservations(active)
      setBlocks(maintenance)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível carregar a fila de solicitações.')
    } finally {
      setLoading(false)
    }
  }, [workspace?.id, canManage])

  useEffect(() => {
    if (canManage) void reload()
    else setLoading(false)
  }, [canManage, reload])

  const total = internalRequests.length + publicRequests.length
  const conflictCount = useMemo(() => {
    const internal = internalRequests.filter((item) => overlaps(
      item.data.slice(0, 10), item.horario_inicio, item.horario_fim, item.labs, activeReservations, blocks, internalRequests, publicRequests, item.id,
    )).length
    const external = publicRequests.filter((item) => overlaps(
      item.data.slice(0, 10), item.horario_inicio, item.horario_fim, item.labs, activeReservations, blocks, internalRequests, publicRequests, item.id,
    )).length
    return internal + external
  }, [internalRequests, publicRequests, activeReservations, blocks])

  const decideInternal = async (item: LabReservation, approve: boolean) => {
    if (!workspace?.id || saving) return
    const reason = approve ? undefined : window.prompt('Informe o motivo da rejeição:')
    if (!approve && (reason == null || reason.trim().length < 3)) return
    setSaving(true)
    setFeedback('')
    try {
      await decideLabReservation(workspace.id, item.id, approve, reason || undefined)
      setFeedback(approve ? 'Solicitação aprovada.' : 'Solicitação rejeitada.')
      await reload()
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      setFeedback(message.includes('lab_reservation_conflict')
        ? 'Não foi possível aprovar: o horário possui conflito com outra reserva ou bloqueio.'
        : 'Não foi possível registrar a decisão. Atualize a fila e tente novamente.')
    } finally {
      setSaving(false)
    }
  }

  const decidePublic = async (item: LabReservationPublicRequest, approve: boolean) => {
    if (!workspace?.id || saving) return
    const reason = approve ? undefined : window.prompt('Informe o motivo da recusa:')
    if (!approve && (reason == null || reason.trim().length < 3)) return
    setSaving(true)
    setFeedback('')
    const workspaceName = workspace.name || 'unidade'
    const emailSubject = approve ? 'Solicitação de reserva aprovada' : 'Solicitação de reserva não aprovada'
    const emailBody = approve
      ? `Olá, ${item.requester_name}.\n\nSua solicitação de reserva do laboratório foi APROVADA.\n\nUnidade: ${workspaceName}\nData: ${dateLabel(item.data)}\nHorário: ${item.horario_inicio.slice(0, 5)} às ${item.horario_fim.slice(0, 5)}\nLaboratório(s): ${item.labs.join(', ')}\nAssunto: ${item.assunto}\n\nAtenciosamente,\nApoio Acadêmico`
      : `Olá, ${item.requester_name}.\n\nSua solicitação de reserva não foi aprovada.\n\nUnidade: ${workspaceName}\nData: ${dateLabel(item.data)}\nHorário: ${item.horario_inicio.slice(0, 5)} às ${item.horario_fim.slice(0, 5)}\nMotivo: ${reason}\n\nAtenciosamente,\nApoio Acadêmico`
    try {
      await decideLabReservationPublicRequest(workspace.id, item.id, approve, reason ?? undefined)
      let copied = false
      try {
        await navigator.clipboard.writeText(`Para: ${item.requester_email}\nAssunto: ${emailSubject}\n\n${emailBody}`)
        copied = true
      } catch { /* A decisão já foi salva; a cópia é apenas uma conveniência. */ }
      setFeedback(copied
        ? `Pedido público ${approve ? 'aprovado' : 'recusado'}; modelo de e-mail copiado para envio manual.`
        : `Pedido público ${approve ? 'aprovado' : 'recusado'}; não foi possível copiar o modelo de e-mail.`)
      await reload()
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      setFeedback(message.includes('lab_reservation_conflict')
        ? 'Não foi possível aprovar: o horário possui conflito com outra reserva ou bloqueio.'
        : 'Não foi possível registrar a decisão. Atualize a fila e tente novamente.')
    } finally {
      setSaving(false)
    }
  }

  if (!canManage) {
    return (
      <div style={{ ...cardStyle, maxWidth: 760, margin: '120px auto 32px', textAlign: 'center' }}>
        <h1 style={{ fontSize: 20, fontWeight: 800, color: 'var(--text-primary)' }}>Acesso restrito</h1>
        <p style={{ color: 'var(--text-muted)', fontSize: 13, marginTop: 8 }}>Somente Apoio Acadêmico e perfis autorizados podem decidir solicitações de reserva.</p>
      </div>
    )
  }

  return (
    <div style={{ maxWidth: 1100, margin: '112px auto 48px', padding: '0 18px', color: 'var(--text-primary)' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 20 }}>
        <div>
          <p style={{ color: 'var(--accent)', fontSize: 11, fontWeight: 800, letterSpacing: '.08em', textTransform: 'uppercase' }}>ReservaLab</p>
          <h1 style={{ fontSize: 26, fontWeight: 850, marginTop: 4 }}>Fila de Solicitações</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: 13, marginTop: 5 }}>Analise os pedidos, confira os possíveis conflitos e faça a decisão manualmente.</p>
        </div>
        <button type="button" onClick={() => void reload()} disabled={loading || saving} style={buttonStyle}>
          <RefreshCw size={14} style={{ display: 'inline', marginRight: 6 }} />Atualizar fila
        </button>
      </header>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16 }}>
        <div style={cardStyle}><strong style={{ fontSize: 22 }}>{total}</strong><p style={{ color: 'var(--text-muted)', fontSize: 11 }}>Aguardando decisão</p></div>
        <div style={cardStyle}><strong style={{ fontSize: 22, color: conflictCount ? '#d97706' : 'var(--text-primary)' }}>{conflictCount}</strong><p style={{ color: 'var(--text-muted)', fontSize: 11 }}>Com possível conflito identificado</p></div>
      </div>

      {error && <p role="alert" style={{ ...cardStyle, color: '#dc2626', marginBottom: 14 }}>{error}</p>}
      {feedback && <p role="status" style={{ ...cardStyle, marginBottom: 14 }}>{feedback}</p>}
      {loading && <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>Carregando solicitações…</p>}

      {!loading && (
        <>
          <section style={{ marginBottom: 24 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 }}>
              <h2 style={{ fontSize: 17, fontWeight: 800 }}>Solicitações de técnicos</h2>
              <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>{internalRequests.length} pendente(s)</span>
            </div>
            {internalRequests.length === 0 && <div style={cardStyle}><p style={{ color: 'var(--text-muted)', fontSize: 13 }}>Nenhuma solicitação de técnico aguardando decisão.</p></div>}
            <div style={{ display: 'grid', gap: 10 }}>
              {internalRequests.map((item) => {
                const conflict = overlaps(item.data.slice(0, 10), item.horario_inicio, item.horario_fim, item.labs, activeReservations, blocks, internalRequests, publicRequests, item.id)
                return (
                  <article key={item.id} style={cardStyle}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 14, flexWrap: 'wrap' }}>
                      <div style={{ flex: 1, minWidth: 240 }}>
                        <strong style={{ fontSize: 14 }}>{item.assunto} · {item.professor}</strong>
                        <p style={{ color: 'var(--text-muted)', fontSize: 12, marginTop: 5 }}>{dateLabel(item.data)} · {item.horario_inicio.slice(0, 5)}–{item.horario_fim.slice(0, 5)} · {item.labs.join(' + ')}</p>
                        <p style={{ color: 'var(--text-muted)', fontSize: 11, marginTop: 4 }}>Solicitado por {item.created_by_name || 'Usuário não identificado'} · {item.finalidade}</p>
                        {conflict && <p role="status" style={{ color: '#d97706', fontSize: 11, fontWeight: 800, marginTop: 8 }}><AlertTriangle size={13} style={{ display: 'inline', marginRight: 4 }} />Possível conflito com reserva, outro pedido pendente ou bloqueio. Verifique antes de decidir.</p>}
                      </div>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                        <button type="button" disabled={saving} onClick={() => void decideInternal(item, false)} style={{ ...buttonStyle, color: '#dc2626' }}><X size={14} style={{ display: 'inline', marginRight: 4 }} />Rejeitar</button>
                        <button type="button" disabled={saving} onClick={() => void decideInternal(item, true)} style={{ ...buttonStyle, background: 'var(--accent)', color: '#fff' }}><Check size={14} style={{ display: 'inline', marginRight: 4 }} />Aprovar</button>
                      </div>
                    </div>
                  </article>
                )
              })}
            </div>
          </section>

          <section>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 }}>
              <h2 style={{ fontSize: 17, fontWeight: 800 }}>Pedidos públicos de professores</h2>
              <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>{publicRequests.length} pendente(s)</span>
            </div>
            {publicRequests.length === 0 && <div style={cardStyle}><p style={{ color: 'var(--text-muted)', fontSize: 13 }}>Nenhum pedido público aguardando decisão.</p></div>}
            <div style={{ display: 'grid', gap: 10 }}>
              {publicRequests.map((item) => {
                const conflict = overlaps(item.data.slice(0, 10), item.horario_inicio, item.horario_fim, item.labs, activeReservations, blocks, internalRequests, publicRequests, item.id)
                return (
                  <article key={item.id} style={cardStyle}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 14, flexWrap: 'wrap' }}>
                      <div style={{ flex: 1, minWidth: 240 }}>
                        <strong style={{ fontSize: 14 }}>{item.requester_name} · {item.requester_email}</strong>
                        <p style={{ color: 'var(--text-muted)', fontSize: 12, marginTop: 5 }}>Professor: {item.professor} · {dateLabel(item.data)} · {item.horario_inicio.slice(0, 5)}–{item.horario_fim.slice(0, 5)} · {item.labs.join(' + ')}</p>
                        <p style={{ fontSize: 12, marginTop: 5 }}>{item.assunto} · {item.finalidade}</p>
                        {item.observacoes && <p style={{ color: 'var(--text-muted)', fontSize: 11, marginTop: 4 }}>Observações: {item.observacoes}</p>}
                        {conflict && <p role="status" style={{ color: '#d97706', fontSize: 11, fontWeight: 800, marginTop: 8 }}><AlertTriangle size={13} style={{ display: 'inline', marginRight: 4 }} />Possível conflito com reserva ativa ou bloqueio. Verifique antes de decidir.</p>}
                      </div>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                        <button type="button" disabled={saving} onClick={() => void decidePublic(item, false)} style={{ ...buttonStyle, color: '#dc2626' }}><X size={14} style={{ display: 'inline', marginRight: 4 }} />Recusar</button>
                        <button type="button" disabled={saving} onClick={() => void decidePublic(item, true)} style={{ ...buttonStyle, background: 'var(--accent)', color: '#fff' }}><Check size={14} style={{ display: 'inline', marginRight: 4 }} />Aprovar</button>
                      </div>
                    </div>
                  </article>
                )
              })}
            </div>
          </section>
        </>
      )}
    </div>
  )
}
