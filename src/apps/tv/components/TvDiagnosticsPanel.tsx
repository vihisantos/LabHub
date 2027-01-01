import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { useProgramming } from '../contexts/ProgrammingContext'
import './TvDiagnosticsPanel.css'

const SHORTCUT = 'Ctrl + Alt + F10'
const COOLDOWN_MS = 10 * 60 * 1000

interface DatabaseMedia {
  id: string
  name: string
  path: string
  category: string
  mediaType: string
  size: number
  modifiedAt: number | null
}

interface DatabaseSnapshot {
  databasePath: string
  media: DatabaseMedia[]
  priorityQueue: string[]
  history: Record<string, number>
  programmingState: Record<string, unknown> | null
  updatedAt: number
}

interface Props {
  currentName: string
  currentCategory: string
  currentPhase: string
  mediaErrors: Array<{ id: string; name: string; category: string; reason: string; at: number }>
}

interface Position { left: number; top: number }

function formatRemaining(ms: number): string {
  if (ms <= 0) return 'Liberado'
  const totalSeconds = Math.ceil(ms / 1000)
  return `${Math.floor(totalSeconds / 60)}m ${String(totalSeconds % 60).padStart(2, '0')}s`
}

function categoryLabel(category: string): string {
  if (category === 'academic') return 'Acadêmico'
  if (category === 'fixed') return 'Fixo'
  if (category === 'informativo') return 'Informativo'
  if (category === 'gallery') return 'Galeria'
  return category
}

export function TvDiagnosticsPanel({ currentName, currentCategory, currentPhase, mediaErrors }: Props) {
  const programming = useProgramming()
  const [open, setOpen] = useState(false)
  const [snapshot, setSnapshot] = useState<DatabaseSnapshot | null>(null)
  const [snapshotError, setSnapshotError] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now())
  const [position, setPosition] = useState<Position>(() => {
    try {
      const saved = localStorage.getItem('labhub-tv-diagnostics-position')
      return saved ? JSON.parse(saved) as Position : { left: 18, top: 18 }
    } catch {
      return { left: 18, top: 18 }
    }
  })
  const drag = useRef<{ pointerId: number; x: number; y: number; left: number; top: number } | null>(null)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.altKey && event.code === 'F10') {
        event.preventDefault()
        setOpen(value => !value)
      }
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const refresh = useCallback(async () => {
    try {
      const result = await invoke<DatabaseSnapshot>('tv_database_snapshot')
      setSnapshot(result)
      setSnapshotError(null)
    } catch (error) {
      setSnapshotError(error instanceof Error ? error.message : String(error))
    }
  }, [])

  useEffect(() => {
    if (!open) return
    void refresh()
    const timer = window.setInterval(() => {
      setNow(Date.now())
      void refresh()
    }, 4000)
    return () => window.clearInterval(timer)
  }, [open, refresh])

  useEffect(() => {
    try { localStorage.setItem('labhub-tv-diagnostics-position', JSON.stringify(position)) } catch { /* storage opcional */ }
  }, [position])

  const media = useMemo(() => {
    const storedHistory = snapshot?.history ?? {}
    const history = Object.keys(storedHistory).length > 0 ? storedHistory : programming.lastVideoPlayedAt
    const all = snapshot?.media?.length
      ? snapshot.media.map(item => ({
          id: item.id, name: item.name, category: item.category, type: item.mediaType,
        }))
      : [
          ...programming.queue.map(item => ({ id: item.id, name: item.file_name, category: 'academic', type: item.file_type })),
          ...programming.fixedContent.map(item => ({ id: item.id, name: item.file_name, category: 'fixed', type: item.file_type })),
          ...programming.informativos.map(item => ({ id: item.id, name: item.file_name, category: 'informativo', type: item.file_type })),
        ]
    const unique = new Map(all.map(item => [item.id, item]))
    return [...unique.values()].map(item => {
      const last = history[item.id]
      const remaining = item.type === 'video' && last !== undefined ? Math.max(0, last + COOLDOWN_MS - now) : 0
      const failed = programming.failedIds.includes(item.id)
      const playedThisRound = item.category === 'academic'
        ? programming.completedIds.includes(item.id)
        : item.category === 'fixed'
          ? programming.fixedRotation.playedIds.includes(item.id)
          : programming.informativoRotation.playedIds.includes(item.id)
      const priority = programming.priorityQueue.some(entry => entry.id === item.id)
      return { ...item, remaining, last, failed, playedThisRound, priority }
    }).sort((a, b) => b.remaining - a.remaining || a.category.localeCompare(b.category))
  }, [snapshot, programming.queue, programming.fixedContent, programming.informativos, programming.lastVideoPlayedAt, programming.failedIds, programming.completedIds, programming.fixedRotation, programming.informativoRotation, programming.priorityQueue, now])

  const counts = useMemo(() => {
    const rows = snapshot?.media ?? []
    if (rows.length === 0) return {
      academic: programming.queue.length,
      fixed: programming.fixedContent.length,
      informativo: programming.informativos.length,
      gallery: programming.galleries.length,
      other: 0,
    }
    return {
      academic: rows.filter(item => item.category === 'academic').length,
      fixed: rows.filter(item => item.category === 'fixed').length,
      informativo: rows.filter(item => item.category === 'informativo').length,
      gallery: rows.filter(item => item.category === 'gallery').length,
      other: rows.filter(item => !['academic', 'fixed', 'informativo', 'gallery'].includes(item.category)).length,
    }
  }, [snapshot, programming.queue.length, programming.fixedContent.length, programming.informativos.length, programming.galleries.length])

  const onDragStart = (event: ReactPointerEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest('button')) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, left: position.left, top: position.top }
  }
  const onDragMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const active = drag.current
    if (!active || active.pointerId !== event.pointerId) return
    const left = Math.max(0, Math.min(window.innerWidth - 680, active.left + event.clientX - active.x))
    const top = Math.max(0, Math.min(window.innerHeight - 120, active.top + event.clientY - active.y))
    setPosition({ left, top })
  }
  const onDragEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId === event.pointerId) drag.current = null
  }

  if (!open) return null

  return (
    <section
      className="tv-diagnostics-panel"
      aria-label="Diagnóstico da programação da TV"
      style={{ left: position.left, top: position.top }}
    >
      <header
        className="tv-diagnostics-panel__header"
        onPointerDown={onDragStart}
        onPointerMove={onDragMove}
        onPointerUp={onDragEnd}
        onPointerCancel={onDragEnd}
      >
        <div className="tv-diagnostics-panel__brand">
          <span className="tv-diagnostics-panel__brand-mark" aria-hidden="true">LH</span>
          <div>
            <div className="tv-diagnostics-panel__eyebrow">LABHUB TV</div>
            <strong className="tv-diagnostics-panel__title">Diagnóstico da programação</strong>
            <div className="tv-diagnostics-panel__subtitle">Monitoramento local · SQLite</div>
          </div>
        </div>
        <div className="tv-diagnostics-panel__header-actions">
          <span className="tv-diagnostics-panel__shortcut">{SHORTCUT}</span>
          <button className="tv-diagnostics-panel__icon-button" onClick={() => void refresh()} aria-label="Atualizar diagnóstico" title="Atualizar">↻</button>
          <button className="tv-diagnostics-panel__icon-button" onClick={() => setOpen(false)} aria-label="Fechar diagnóstico" title="Fechar">×</button>
        </div>
      </header>

      <div className="tv-diagnostics-panel__content">
        <div className="tv-diagnostics-panel__statusbar" role="status" aria-live="polite">
          <span className={`tv-diagnostics-panel__status-dot ${programming.isWaitingForEligible ? 'is-waiting' : 'is-active'}`} />
          <span>{programming.isWaitingForEligible ? 'Aguardando conteúdo elegível' : 'Programação em execução'}</span>
          <span className="tv-diagnostics-panel__status-separator">·</span>
          <span>{programming.ready ? 'Biblioteca carregada' : 'Carregando biblioteca'}</span>
        </div>

        <div className="tv-diagnostics-panel__metrics">
          {[
            ['Acadêmicos', counts.academic],
            ['Fixos', counts.fixed],
            ['Informativos', counts.informativo],
            ['Galerias', counts.gallery],
            ['Novidades', snapshot?.priorityQueue.length ?? 0],
            ['Falhas', programming.failedIds.length],
          ].map(([label, value]) => (
            <div className="tv-diagnostics-panel__metric" key={label}>
              <span className="tv-diagnostics-panel__metric-label">{label}</span>
              <strong className="tv-diagnostics-panel__metric-value">{value}</strong>
            </div>
          ))}
        </div>

        <section className="tv-diagnostics-panel__section">
          <div className="tv-diagnostics-panel__section-heading">
            <h3>Em exibição</h3>
            <span className="tv-diagnostics-panel__live-label"><i /> AGORA</span>
          </div>
          <div className="tv-diagnostics-panel__current">
            <div className="tv-diagnostics-panel__current-mark" aria-hidden="true">▶</div>
            <div className="tv-diagnostics-panel__current-copy">
              <span className="tv-diagnostics-panel__current-kicker">{categoryLabel(currentCategory)} · {currentPhase}</span>
              <strong className="tv-diagnostics-panel__current-title">{currentName || 'Nenhum conteúdo em reprodução'}</strong>
            </div>
            <span className={`tv-diagnostics-panel__state ${programming.isWaitingForEligible ? 'is-waiting' : 'is-active'}`}>
              {programming.isWaitingForEligible ? 'Em espera' : 'Ativo'}
            </span>
          </div>
        </section>

        <section className="tv-diagnostics-panel__section">
          <div className="tv-diagnostics-panel__section-heading">
            <h3>Cadência e programação</h3>
            <span className="tv-diagnostics-panel__muted">Próximas seleções</span>
          </div>
          <div className="tv-diagnostics-panel__details">
            <div className="tv-diagnostics-panel__detail">
              <span>Acadêmicos desde fixo</span><strong>{programming.academicSinceLastFixed} <small>/ 4</small></strong>
            </div>
            <div className="tv-diagnostics-panel__detail">
              <span>Acadêmicos desde informativo</span><strong>{programming.academicSinceLastInformativo} <small>/ 7</small></strong>
            </div>
            <div className="tv-diagnostics-panel__detail">
              <span>Próximo acadêmico</span><strong title={programming.currentItem?.file_name}>{programming.currentItem?.file_name ?? 'Nenhum elegível'}</strong>
            </div>
            <div className="tv-diagnostics-panel__detail">
              <span>Próximo fixo</span><strong>{programming.nextFixedId ?? (programming.isFixedDue ? 'Pendente · sem item elegível' : 'Cadência não vencida')}</strong>
            </div>
            <div className="tv-diagnostics-panel__detail">
              <span>Próximo informativo</span><strong title={programming.nextInformativo?.file_name}>{programming.nextInformativo?.file_name ?? (programming.informativoDue ? 'Pendente · sem item elegível' : 'Cadência não vencida')}</strong>
            </div>
            <div className="tv-diagnostics-panel__detail">
              <span>Rodada fixa</span><strong>{programming.fixedRotation.playedIds.length} <small>/ {programming.fixedRotation.roundIds.length} concluídos</small></strong>
            </div>
            <div className="tv-diagnostics-panel__detail">
              <span>Rodada informativa</span><strong>{programming.informativoRotation.playedIds.length} <small>/ {programming.informativoRotation.roundIds.length} concluídos</small></strong>
            </div>
          </div>
        </section>

        <section className="tv-diagnostics-panel__section">
          <div className="tv-diagnostics-panel__section-heading">
            <h3>Primeira reprodução</h3>
            <span className="tv-diagnostics-panel__count">{programming.priorityQueue.length} na fila</span>
          </div>
          <div className="tv-diagnostics-panel__queue">
            {programming.priorityQueue.map((entry, index) => (
              <div className="tv-diagnostics-panel__queue-item" key={entry.id}>
                <span className="tv-diagnostics-panel__queue-index">{String(index + 1).padStart(2, '0')}</span>
                <span className="tv-diagnostics-panel__queue-name">{entry.item.file_name}</span>
                <span className="tv-diagnostics-panel__tag">{categoryLabel(entry.category)}</span>
              </div>
            ))}
            {programming.priorityQueue.length === 0 && <div className="tv-diagnostics-panel__empty">Nenhuma novidade aguardando a primeira reprodução.</div>}
          </div>
        </section>

        <section className="tv-diagnostics-panel__section">
          <div className="tv-diagnostics-panel__section-heading">
            <h3>Falhas recentes de mídia</h3>
            <span className="tv-diagnostics-panel__count">{mediaErrors.length} registradas</span>
          </div>
          <div className="tv-diagnostics-panel__queue">
            {mediaErrors.map((failure, index) => (
              <div className="tv-diagnostics-panel__queue-item" key={failure.id + ':' + failure.at + ':' + index}>
                <span className="tv-diagnostics-panel__queue-index">{new Date(failure.at).toLocaleTimeString()}</span>
                <span className="tv-diagnostics-panel__queue-name" title={failure.reason}>{failure.name} · {categoryLabel(failure.category)} — {failure.reason}</span>
              </div>
            ))}
            {mediaErrors.length === 0 && <div className="tv-diagnostics-panel__empty">Nenhuma falha de reprodução nesta sessão.</div>}
          </div>
        </section>

        <section className="tv-diagnostics-panel__section">
          <div className="tv-diagnostics-panel__section-heading">
            <h3>Biblioteca e cooldown</h3>
            <span className="tv-diagnostics-panel__count">{media.length} mídias</span>
          </div>
          <div className="tv-diagnostics-panel__media-table">
            <div className="tv-diagnostics-panel__media-head"><span>CONTEÚDO</span><span>DISPONIBILIDADE</span></div>
            <div className="tv-diagnostics-panel__media-list">
              {media.map(item => (
                <div className="tv-diagnostics-panel__media-row" key={item.id}>
                  <div className="tv-diagnostics-panel__media-copy">
                    <span className={`tv-diagnostics-panel__media-name ${item.failed ? 'has-error' : ''}`} title={item.name}>{item.name}</span>
                    <span className="tv-diagnostics-panel__media-meta">{categoryLabel(item.category)}{item.failed ? ' · falha na reprodução' : ''}</span>
                  </div>
                  <span className={`tv-diagnostics-panel__availability ${item.failed ? 'is-error' : item.remaining > 0 ? 'is-cooldown' : 'is-ready'}`}>
                    {item.failed ? 'Erro' : item.remaining > 0 ? formatRemaining(item.remaining) : item.playedThisRound ? 'Exibido na rodada' : item.priority ? 'Primeira reprodução' : item.type === 'image' ? 'Sem cooldown' : 'Liberado'}
                  </span>
                </div>
              ))}
              {media.length === 0 && <div className="tv-diagnostics-panel__empty">Nenhuma mídia catalogada ainda.</div>}
            </div>
          </div>
        </section>

        <footer className="tv-diagnostics-panel__footer">
          <div className="tv-diagnostics-panel__footer-heading">
            <strong>Banco local · SQLite</strong>
            <span className={snapshotError ? 'has-error' : 'is-healthy'}>{snapshotError ? 'Atenção' : snapshot ? 'Sincronizado' : 'Conectando'}</span>
          </div>
          <div className="tv-diagnostics-panel__database-path" title={snapshot?.databasePath}>{snapshot?.databasePath ?? 'Banco ainda não inicializado'}</div>
          <div className="tv-diagnostics-panel__footer-meta">
            <span>{snapshotError ? `Erro: ${snapshotError}` : snapshot ? `Última leitura às ${new Date(snapshot.updatedAt).toLocaleTimeString()}` : 'Obtendo snapshot do banco…'}</span>
            <span>{programming.discoveryError ?? 'Descoberta sem erros'}</span>
          </div>
        </footer>
      </div>
    </section>
  )
}
