import { useCallback, useEffect, useMemo, useState } from 'react'
import { icons } from '../../../lib/icons'
import { systemHealthService, type SystemHealthResponse } from '../services/systemHealthService'

const REFRESH_MS = 30_000

function formatTimestamp(seconds: number | null | undefined): string {
  if (!seconds) return 'Ainda não registrado'
  return new Date(seconds * 1000).toLocaleString('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'medium',
  })
}

function formatAge(seconds: number | null): string {
  if (seconds === null) return 'Sem heartbeat registrado'
  if (seconds < 60) return 'há menos de 1 minuto'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `há ${minutes} min`
  const hours = Math.floor(minutes / 60)
  return `há ${hours}h ${minutes % 60}min`
}

function StatusPill({ tone, children }: { tone: 'ok' | 'warning' | 'error' | 'muted'; children: React.ReactNode }) {
  const styles = {
    ok: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    warning: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
    error: 'bg-red-500/10 text-red-600 dark:text-red-400',
    muted: 'bg-input text-fg-muted',
  }
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-[10px] font-semibold ${styles[tone]}`}>{children}</span>
}

function Metric({ label, value }: { label: string; value: number | null | undefined }) {
  return (
    <div className="rounded-xl bg-input/60 p-3">
      <p className="text-[10px] text-fg-muted">{label}</p>
      <p className="mt-1 text-xl font-bold tabular-nums text-fg">{value ?? '—'}</p>
    </div>
  )
}

export function SystemHealthPage() {
  const [data, setData] = useState<SystemHealthResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [refreshedAt, setRefreshedAt] = useState<number | null>(null)

  const refresh = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true)
    else setLoading(true)
    setError('')
    try {
      const result = await systemHealthService.get()
      setData(result)
      setRefreshedAt(Date.now())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível consultar a saúde do sistema.')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => void refresh(true), REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [refresh])

  const health = useMemo(() => {
    if (!data?.last_tick) return { tone: 'muted' as const, label: 'Aguardando dados' }
    if (data.last_tick.status === 'error') return { tone: 'error' as const, label: 'Falha no processamento' }
    if (data.periodic_heartbeat_age_seconds === null) return { tone: 'warning' as const, label: 'Heartbeat ausente' }
    if (data.periodic_heartbeat_age_seconds > data.periodic_heartbeat_max_age_seconds) {
      return { tone: 'warning' as const, label: 'Heartbeat atrasado' }
    }
    return { tone: 'ok' as const, label: 'Operação normal' }
  }, [data])

  const snapshot = data?.last_tick
  const chamadosError = snapshot?.chamados?.error || snapshot?.chamados?.reconcile_error
  const periodicItems = Object.entries(snapshot?.periodic ?? {})

  return (
    <div className="space-y-4">
      <section className="rounded-xl bg-card p-5 shadow-[var(--shadow-card)]">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <icons.ui.alertCircle size={18} className="text-indigo-500" />
              <h2 className="text-lg font-bold text-fg">Saúde do Sistema</h2>
            </div>
            <p className="mt-1 text-xs text-fg-muted">
              Monitoramento operacional do processamento de notificações e Chamados.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void refresh(true)}
            disabled={refreshing}
            aria-label="Atualizar monitoramento"
            className="rounded-lg bg-input p-2 text-fg-muted transition-colors hover:text-fg disabled:opacity-50"
          >
            <icons.ui.refresh size={16} className={refreshing ? 'animate-spin' : ''} />
          </button>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <StatusPill tone={error ? 'error' : health.tone}>{error ? 'Consulta indisponível' : health.label}</StatusPill>
          <span className="text-[10px] text-fg-dim">Atualização automática a cada 30 segundos</span>
        </div>
        {error && <p role="alert" className="mt-3 rounded-lg bg-red-500/10 p-3 text-xs text-red-600 dark:text-red-400">{error}</p>}
      </section>

      {loading && !data ? (
        <div className="rounded-xl bg-card p-5 text-sm text-fg-muted">Carregando indicadores...</div>
      ) : (
        <>
          <section className="rounded-xl bg-card p-4 shadow-[var(--shadow-card)]">
            <h3 className="text-xs font-semibold text-fg-muted">Agendador e execução</h3>
            <div className="mt-3 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-fg-muted">Último Tick recebido</span>
                <span className="text-right text-xs font-medium text-fg">{formatTimestamp(snapshot?.timestamp)}</span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-fg-muted">Heartbeat periódico</span>
                <span className="text-right text-xs font-medium text-fg">{formatAge(data?.periodic_heartbeat_age_seconds ?? null)}</span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-fg-muted">Última atualização deste painel</span>
                <span className="text-right text-xs text-fg-dim">{refreshedAt ? new Date(refreshedAt).toLocaleTimeString('pt-BR') : '—'}</span>
              </div>
            </div>
            <p className="mt-3 text-[10px] leading-relaxed text-fg-dim">
              O heartbeat só é renovado quando a execução periódica assinada termina sem falhas. Um HTTP 200 isolado não é considerado prova de saúde.
            </p>
          </section>

          <section className="rounded-xl bg-card p-4 shadow-[var(--shadow-card)]">
            <h3 className="text-xs font-semibold text-fg-muted">Fila de notificações</h3>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Metric label="Buscadas" value={snapshot?.queue?.fetched} />
              <Metric label="Entregues" value={snapshot?.queue?.delivered} />
              <Metric label="Falhas" value={snapshot?.queue?.failed} />
              <Metric label="Reprocessadas" value={snapshot?.queue?.retried} />
            </div>
            <p className="mt-2 text-[10px] text-fg-dim">Estado reportado pelo worker: {snapshot?.queue?.status ?? 'Sem dados'}</p>
          </section>

          <section className="rounded-xl bg-card p-4 shadow-[var(--shadow-card)]">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-fg-muted">Dispatcher de Chamados</h3>
              <StatusPill tone={chamadosError ? 'error' : snapshot?.chamados?.enabled ? 'ok' : 'muted'}>
                {chamadosError ? 'Com falha' : snapshot?.chamados?.enabled ? 'Habilitado' : 'Desabilitado'}
              </StatusPill>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Metric label="Reclamados" value={snapshot?.chamados?.claimed} />
              <Metric label="Publicados" value={snapshot?.chamados?.published} />
              <Metric label="Reprocessados" value={snapshot?.chamados?.retried} />
              <Metric label="Fila morta" value={snapshot?.chamados?.dead} />
            </div>
            {chamadosError && <p className="mt-3 rounded-lg bg-red-500/10 p-3 text-xs text-red-600 dark:text-red-400">Código de erro: {chamadosError}</p>}
          </section>

          <section className="rounded-xl bg-card p-4 shadow-[var(--shadow-card)]">
            <h3 className="text-xs font-semibold text-fg-muted">Verificações periódicas</h3>
            {periodicItems.length === 0 ? (
              <p className="mt-3 text-xs text-fg-dim">Nenhuma verificação registrada nesta execução.</p>
            ) : (
              <div className="mt-3 space-y-2">
                {periodicItems.map(([name, item]) => (
                  <div key={name} className="flex items-center justify-between gap-3 rounded-lg bg-input/50 p-3">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-fg">{name}</p>
                      <p className="mt-0.5 text-[10px] text-fg-dim">
                        {item.checked ?? 0} verificadas · {item.queued ?? 0} na fila · {item.sent ?? 0} enviadas
                      </p>
                    </div>
                    <StatusPill tone={item.error ? 'error' : 'ok'}>{item.error ? 'Falha' : 'OK'}</StatusPill>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
      <p className="px-1 text-[10px] text-fg-dim">
        Dados operacionais resumidos, sem conteúdo de mensagens, dados pessoais ou identificadores de chamados. O histórico exibido corresponde à última execução armazenada (retenção máxima de 24 horas).
      </p>
    </div>
  )
}
