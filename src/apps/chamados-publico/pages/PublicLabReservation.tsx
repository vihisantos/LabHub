import { useEffect, useMemo, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { defaultDb } from '../../../lib/supabase'

type PublicWorkspace = { id: string; name: string; lab_count: number }

type RequestStatus = {
  id: string
  requester_name: string
  professor: string
  assunto: string
  data: string
  horario_inicio: string
  horario_fim: string
  labs: string[]
  status: 'pendente' | 'aprovada' | 'recusada'
  rejection_reason?: string | null
  created_at: string
}

const todayLocal = () => { const now = new Date(); now.setMinutes(now.getMinutes() - now.getTimezoneOffset()); return now.toISOString().slice(0, 10) }

const fieldClass = 'w-full rounded-xl border border-line bg-input px-3 py-3 text-sm text-fg outline-none transition focus:border-primary'

export function PublicLabReservation() {
  const [workspaces, setWorkspaces] = useState<PublicWorkspace[]>([])
  const [loadingWorkspaces, setLoadingWorkspaces] = useState(true)
  const [workspaceError, setWorkspaceError] = useState(false)
  const location = useLocation()
  const token = new URLSearchParams(location.hash.replace(/^#/, '')).get('token') || ''
  const [workspaceId, setWorkspaceId] = useState('')
  const [workspaceName, setWorkspaceName] = useState('')
  const [labCount, setLabCount] = useState(0)
  const [issued, setIssued] = useState('')
  const [loadingContext, setLoadingContext] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [tracking, setTracking] = useState<RequestStatus | null>(null)
  const [protocol, setProtocol] = useState('')
  const [form, setForm] = useState({ requester_name: '', requester_email: '', professor: '', assunto: '', finalidade: '', observacoes: '', alunos: '', data: '', horario_inicio: '07:00', horario_fim: '08:00', labs: ['LAB01'], website: '' })

  const reload = async () => {
    setLoadingWorkspaces(true)
    setWorkspaceError(false)
    try {
      const response = await fetch('/api/public/reservalab/workspaces')
      const body = await response.json().catch(() => ({}))
      if (!response.ok || !Array.isArray(body.workspaces)) throw new Error('Falha ao carregar unidades')
      setWorkspaces(body.workspaces as PublicWorkspace[])
    } catch { setWorkspaces([]); setWorkspaceError(true) }
    finally { setLoadingWorkspaces(false) }
  }

  useEffect(() => { void reload() }, [])

  useEffect(() => {
    if (!token) return
    let active = true
    fetch('/api/public/reservalab/requests/status', { headers: { 'X-Reservation-Tracking-Token': token } }).then(async (response) => {
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error || 'Solicitação não encontrada.')
      if (active) setTracking(body.request as RequestStatus)
    }).catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : 'Não foi possível consultar.') })
    return () => { active = false }
  }, [token])

  const selectedWorkspace = useMemo(() => workspaces.find((item) => item.id === workspaceId), [workspaces, workspaceId])

  const chooseWorkspace = async (id: string) => {
    setWorkspaceId(id)
    setIssued('')
    setWorkspaceName('')
    setLabCount(0)
    if (!id) return
    setLoadingContext(true)
    setError('')
    try {
      const response = await fetch(`/api/public/reservalab/context?workspace_id=${encodeURIComponent(id)}`)
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error || 'Não foi possível carregar a unidade.')
      setWorkspaceName(body.workspace.name)
      setLabCount(Number(body.workspace.lab_count) || 0)
      setIssued(body.form_issued_at_signed)
      setForm((current) => ({ ...current, labs: Number(body.workspace.lab_count) > 0 ? ['LAB01'] : [] }))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível carregar a unidade.')
    } finally {
      setLoadingContext(false)
    }
  }

  const toggleLab = (lab: string) => setForm((current) => ({ ...current, labs: current.labs.includes(lab) ? current.labs.filter((item) => item !== lab) : [...current.labs, lab] }))

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError('')
    if (!workspaceId || !issued || !selectedWorkspace || form.labs.length === 0) {
      setError('Selecione uma unidade e ao menos um laboratório. Aguarde o carregamento dos dados da unidade antes de enviar.')
      return
    }
    if (form.horario_fim <= form.horario_inicio) {
      setError('O horário de término precisa ser posterior ao horário de início.')
      return
    }
    setLoading(true)
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      let accessToken: string | undefined
      try {
        const sessionResult = await defaultDb?.auth.getSession()
        accessToken = sessionResult?.data.session?.access_token
      } catch {
        // Falha ao recuperar a sessão não deve bloquear o formulário anônimo.
      }
      if (accessToken) headers.Authorization = `Bearer ${accessToken}`
      const response = await fetch('/api/public/reservalab/requests', {
        method: 'POST', headers,
        body: JSON.stringify({ ...form, workspace_id: workspaceId, form_issued_at_signed: issued, alunos: form.alunos || null }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error || 'Não foi possível enviar a solicitação.')
      window.history.replaceState({}, '', `${window.location.pathname}#token=${encodeURIComponent(body.tracking_token)}`)
      setProtocol(body.tracking_token)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível enviar a solicitação.')
    } finally { setLoading(false) }
  }

  if (tracking) {
    const statusText = tracking.status === 'pendente' ? 'Aguardando análise do NSA' : tracking.status === 'aprovada' ? 'Solicitação aprovada' : 'Solicitação recusada'
    return <main className="mx-auto max-w-2xl px-4 py-10"><section className="rounded-2xl border border-line bg-card p-6 shadow-sm"><p className="text-xs font-semibold uppercase tracking-wider text-fg-dim">Acompanhamento de solicitação</p><h1 className="mt-2 text-2xl font-bold text-fg">{statusText}</h1><p className="mt-3 text-sm text-fg-dim">{tracking.assunto} · {tracking.data} · {tracking.horario_inicio}–{tracking.horario_fim}</p>{tracking.status === 'pendente' && <p className="mt-4 rounded-xl bg-input p-4 text-sm text-fg">O NSA da unidade ainda precisa validar sua solicitação. A confirmação será feita diretamente pelo NSA.</p>}{tracking.status === 'aprovada' && <p className="mt-4 rounded-xl bg-input p-4 text-sm text-fg">O NSA aprovou o pedido. Aguarde a comunicação enviada diretamente pela equipe.</p>}{tracking.status === 'recusada' && <p className="mt-4 rounded-xl bg-input p-4 text-sm text-fg">{tracking.rejection_reason || 'O NSA não aprovou a solicitação.'}</p>}<p className="mt-5 break-all text-xs text-fg-dim">Guarde este link para consultar novamente: {window.location.href}</p></section></main>
  }

  if (protocol) return <main className="mx-auto max-w-2xl px-4 py-10"><section className="rounded-2xl border border-line bg-card p-6 shadow-sm"><p className="text-xs font-semibold uppercase tracking-wider text-fg-dim">Solicitação registrada</p><h1 className="mt-2 text-2xl font-bold text-fg">Pedido enviado ao NSA</h1><p className="mt-3 text-sm text-fg-dim">Sua solicitação ainda não é uma reserva confirmada. O NSA vai verificar se você é professor e analisar os dados antes de decidir.</p><a className="mt-5 inline-flex rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-white" href={`/chamados-publico/reservalab#token=${encodeURIComponent(protocol)}`}>Acompanhar solicitação</a><p className="mt-4 break-all text-xs text-fg-dim">Token de acompanhamento: {protocol}</p><button className="mt-3 text-sm font-medium text-primary underline" onClick={() => navigator.clipboard?.writeText(`${window.location.origin}/chamados-publico/reservalab#token=${encodeURIComponent(protocol)}`)}>Copiar link de acompanhamento</button></section></main>

  return <main className="mx-auto max-w-3xl px-4 py-8 sm:py-12"><div className="mb-7"><p className="text-xs font-semibold uppercase tracking-widest text-fg-dim">Pedidos de laboratório</p><h1 className="mt-2 text-3xl font-bold tracking-tight text-fg">Solicitar uso de laboratório</h1><p className="mt-3 max-w-2xl text-sm leading-6 text-fg-dim">Página exclusiva para professores enviarem pedidos de utilização dos laboratórios. Este pedido não cria uma reserva: o Apoio Acadêmico da unidade confere as informações e decide se pode ser aprovado.</p></div>
    <form onSubmit={submit} className="space-y-6 rounded-2xl border border-line bg-card p-5 shadow-sm sm:p-7">
      <div><label className="mb-2 block text-sm font-medium text-fg">Unidade</label><select className={fieldClass} value={workspaceId} onChange={(event) => void chooseWorkspace(event.target.value)} required><option value="">Selecione a unidade</option>{workspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}</select>{workspaceError && <button type="button" onClick={() => void reload()} className="mt-2 text-xs text-primary underline">Tentar carregar unidades novamente</button>}{loadingWorkspaces && <p className="mt-2 text-xs text-fg-dim">Carregando unidades…</p>}{loadingContext && <p className="mt-2 text-xs text-fg-dim">Carregando laboratórios…</p>}{workspaceName && <p className="mt-2 text-xs text-fg-dim">Solicitação para {workspaceName}</p>}</div>
      <div className="grid gap-4 sm:grid-cols-2"><div><label className="mb-2 block text-sm font-medium text-fg">Seu nome completo</label><input className={fieldClass} maxLength={120} autoComplete="name" value={form.requester_name} onChange={(e) => setForm({ ...form, requester_name: e.target.value })} required /></div><div><label className="mb-2 block text-sm font-medium text-fg">E-mail institucional</label><input className={fieldClass} type="email" maxLength={254} autoComplete="email" value={form.requester_email} onChange={(e) => setForm({ ...form, requester_email: e.target.value })} required /></div></div>
      <div><label className="mb-2 block text-sm font-medium text-fg">Nome para identificação na reserva</label><input className={fieldClass} maxLength={120} value={form.professor} onChange={(e) => setForm({ ...form, professor: e.target.value })} required /></div>
      <div><label className="mb-2 block text-sm font-medium text-fg">Laboratório(s)</label><div className="flex flex-wrap gap-2">{Array.from({ length: labCount }, (_, index) => `LAB${String(index + 1).padStart(2, '0')}`).map((lab) => <label key={lab} className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm ${form.labs.includes(lab) ? 'border-primary bg-primary/10 text-fg' : 'border-line text-fg-dim'}`}><input type="checkbox" checked={form.labs.includes(lab)} onChange={() => toggleLab(lab)} />{lab.replace('LAB', 'Lab ')}</label>)}</div></div>
      <div className="grid gap-4 sm:grid-cols-3"><div><label className="mb-2 block text-sm font-medium text-fg">Data</label><input className={fieldClass} type="date" min={todayLocal()} value={form.data} onChange={(e) => setForm({ ...form, data: e.target.value })} required /></div><div><label className="mb-2 block text-sm font-medium text-fg">Início</label><input className={fieldClass} type="time" min="07:00" max="19:30" value={form.horario_inicio} onChange={(e) => setForm({ ...form, horario_inicio: e.target.value })} required /></div><div><label className="mb-2 block text-sm font-medium text-fg">Fim</label><input className={fieldClass} type="time" min="07:30" max="20:00" value={form.horario_fim} onChange={(e) => setForm({ ...form, horario_fim: e.target.value })} required /></div></div>
      <div><label className="mb-2 block text-sm font-medium text-fg">Assunto / disciplina</label><input className={fieldClass} maxLength={160} value={form.assunto} onChange={(e) => setForm({ ...form, assunto: e.target.value })} required /></div>
      <div><label className="mb-2 block text-sm font-medium text-fg">Finalidade da utilização</label><textarea className={fieldClass} rows={3} maxLength={2000} value={form.finalidade} onChange={(e) => setForm({ ...form, finalidade: e.target.value })} required /></div>
      <div className="grid gap-4 sm:grid-cols-2"><div><label className="mb-2 block text-sm font-medium text-fg">Quantidade de alunos</label><input className={fieldClass} type="number" min="1" max="200" value={form.alunos} onChange={(e) => setForm({ ...form, alunos: e.target.value })} /></div><div><label className="mb-2 block text-sm font-medium text-fg">Observações</label><input className={fieldClass} maxLength={2000} value={form.observacoes} onChange={(e) => setForm({ ...form, observacoes: e.target.value })} /></div></div>
      <input aria-hidden="true" tabIndex={-1} autoComplete="off" className="hidden" value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} />
      {error && <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-600">{error}</p>}
      <div className="rounded-xl bg-input p-4 text-xs leading-5 text-fg-dim">O NSA é responsável por verificar se o solicitante é professor e se o pedido pode ser aprovado. Se você estiver conectado à sua conta LabHub, ela será vinculada como responsável principal; sem sessão, o NSA que aprovar ficará como responsável registrado. Alunos não podem solicitar ou reservar laboratórios diretamente. O LabHub não envia e-mails automaticamente.</div>
      {!issued && workspaceId && !loadingContext && <p role="status" className="text-xs text-amber-600">A unidade ainda não terminou de carregar. Selecione-a novamente ou tente atualizar a página.</p>}
      <button type="submit" disabled={loading || loadingContext || loadingWorkspaces} className="w-full rounded-xl bg-primary px-5 py-3.5 text-sm font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-50">{loading ? 'Enviando…' : 'Enviar pedido para análise'}</button>
    </form></main>
}
