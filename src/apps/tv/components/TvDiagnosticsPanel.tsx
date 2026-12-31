import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { useProgramming } from '../contexts/ProgrammingContext'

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

export function TvDiagnosticsPanel({ currentName, currentCategory, currentPhase }: Props) {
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
    const left = Math.max(0, Math.min(window.innerWidth - 340, active.left + event.clientX - active.x))
    const top = Math.max(0, Math.min(window.innerHeight - 120, active.top + event.clientY - active.y))
    setPosition({ left, top })
  }
  const onDragEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId === event.pointerId) drag.current = null
  }

  if (!open) return null

  const panelStyle = {
    position: 'fixed' as const,
    left: position.left,
    top: position.top,
    zIndex: 10000,
    width: 'min(540px, calc(100vw - 24px))',
    maxHeight: 'min(78vh, 760px)',
    overflow: 'hidden',
    color: '#e2e8f0',
    background: 'rgba(9, 15, 28, 0.97)',
    border: '1px solid rgba(148, 163, 184, 0.32)',
    borderRadius: 14,
    boxShadow: '0 20px 70px rgba(0,0,0,.55)',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    fontSize: 12,
  }

  return (
    <section style={panelStyle} aria-label="Diagnóstico da programação da TV">
      <header
        onPointerDown={onDragStart}
        onPointerMove={onDragMove}
        onPointerUp={onDragEnd}
        onPointerCancel={onDragEnd}
        style={{ padding: '12px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'move', background: '#172033', borderBottom: '1px solid #334155', touchAction: 'none' }}
      >
        <div>
          <strong style={{ color: '#f8fafc', fontSize: 13 }}>LabHub TV · Diagnóstico</strong>
          <div style={{ color: '#94a3b8', marginTop: 3 }}>Arraste para reposicionar · {SHORTCUT} fecha/abre</div>
        </div>
        <button onClick={() => setOpen(false)} aria-label="Fechar diagnóstico" style={{ color: '#cbd5e1', background: 'transparent', border: 0, fontSize: 20, cursor: 'pointer' }}>×</button>
      </header>

      <div style={{ padding: 14, overflowY: 'auto', maxHeight: 'calc(min(78vh, 760px) - 52px)' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,minmax(0,1fr))', gap: 8 }}>
          {[
            ['Acadêmicos', counts.academic],
            ['Fixos', counts.fixed],
            ['Informativos', counts.informativo],
            ['Galerias', counts.gallery],
            ['Fila prioritária', snapshot?.priorityQueue.length ?? 0],
            ['Falhas', programming.failedIds.length],
          ].map(([label, value]) => (
            <div key={label} style={{ background: '#172033', border: '1px solid #334155', borderRadius: 8, padding: 9 }}>
              <div style={{ color: '#94a3b8', fontSize: 10 }}>{label}</div>
              <strong style={{ color: '#f8fafc', fontSize: 18 }}>{value}</strong>
            </div>
          ))}
        </div>

        <div style={{ marginTop: 12, padding: 10, borderRadius: 8, background: '#172033', border: '1px solid #334155' }}>
          <div style={{ color: '#94a3b8', fontSize: 10, marginBottom: 5 }}>EM EXIBIÇÃO</div>
          <strong style={{ color: '#f8fafc' }}>{currentName || 'Nenhum conteúdo'}</strong>
          <div style={{ color: '#a5b4fc', marginTop: 4 }}>{categoryLabel(currentCategory)} · fase: {currentPhase}</div>
          <div style={{ color: programming.isWaitingForEligible ? '#fbbf24' : '#86efac', marginTop: 4 }}>
            {programming.isWaitingForEligible ? 'Aguardando conteúdo elegível' : 'Programação ativa'}
          </div>
        </div>

        <div style={{ marginTop: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 7 }}>
            <strong style={{ color: '#f8fafc' }}>Cadência e próximas seleções</strong>
            <button onClick={() => void refresh()} style={{ background: '#334155', color: '#e2e8f0', border: 0, borderRadius: 6, padding: '5px 8px', cursor: 'pointer' }}>Atualizar</button>
          </div>
          <div style={{ color: '#cbd5e1', lineHeight: 1.8 }}>
            Acadêmicos desde fixo: {programming.academicSinceLastFixed} / 4<br />
            Acadêmicos desde informativo: {programming.academicSinceLastInformativo} / 7<br />
            Próximo acadêmico: {programming.currentItem?.file_name ?? 'nenhum elegível'}<br />
            Próximo fixo: {programming.nextFixedId ?? (programming.isFixedDue ? 'pendente / sem item elegível' : 'cadência não vencida')}<br />
            Próximo informativo: {programming.nextInformativo?.file_name ?? (programming.informativoDue ? 'pendente / sem item elegível' : 'cadência não vencida')}<br />
            Rodada fixa: {programming.fixedRotation.playedIds.length} / {programming.fixedRotation.roundIds.length} concluídos<br />
            Rodada informativa: {programming.informativoRotation.playedIds.length} / {programming.informativoRotation.roundIds.length} concluídos
          </div>
        </div>

        <div style={{ marginTop: 12 }}>
          <strong style={{ color: '#f8fafc' }}>Fila de primeira reprodução</strong>
          <div style={{ marginTop: 7, border: '1px solid #334155', borderRadius: 8 }}>
            {programming.priorityQueue.map((entry, index) => (
              <div key={entry.id} style={{ padding: '7px 9px', borderBottom: '1px solid rgba(51,65,85,.65)', color: '#e2e8f0' }}>
                {index + 1}. {entry.item.file_name} <span style={{ color: '#a5b4fc' }}>· {categoryLabel(entry.category)}</span>
              </div>
            ))}
            {programming.priorityQueue.length === 0 && <div style={{ padding: 10, color: '#94a3b8' }}>Nenhuma novidade pendente.</div>}
          </div>
        </div>

        <div style={{ marginTop: 12 }}>
          <strong style={{ color: '#f8fafc' }}>Cooldown por conteúdo</strong>
          <div style={{ marginTop: 7, maxHeight: 210, overflowY: 'auto', border: '1px solid #334155', borderRadius: 8 }}>
            {media.map(item => (
              <div key={item.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '7px 9px', borderBottom: '1px solid rgba(51,65,85,.65)' }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ color: item.failed ? '#fca5a5' : '#e2e8f0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.name}</div>
                  <div style={{ color: '#94a3b8', fontSize: 10 }}>{categoryLabel(item.category)}{item.failed ? ' · falhou' : ''}</div>
                </div>
                <strong style={{ whiteSpace: 'nowrap', color: item.failed ? '#fca5a5' : item.remaining > 0 ? '#fbbf24' : '#86efac' }}>
                  {item.failed ? 'Erro' : item.remaining > 0 ? formatRemaining(item.remaining) : item.playedThisRound ? 'Já exibido na rodada' : item.priority ? 'Primeira reprodução pendente' : item.type === 'image' ? 'Sem cooldown' : 'Liberado'}
                </strong>
              </div>
            ))}
            {media.length === 0 && <div style={{ padding: 12, color: '#94a3b8' }}>Nenhuma mídia catalogada.</div>}
          </div>
        </div>

        <div style={{ marginTop: 12, padding: 10, borderRadius: 8, background: '#111827', border: '1px solid #334155', color: '#94a3b8', overflowWrap: 'anywhere' }}>
          <strong style={{ color: '#cbd5e1' }}>SQLite local</strong><br />
          {snapshot?.databasePath ?? 'Banco ainda não inicializado'}<br />
          {snapshotError ? <span style={{ color: '#fca5a5' }}>Erro: {snapshotError}</span> : snapshot ? `Atualizado: ${new Date(snapshot.updatedAt).toLocaleTimeString()}` : 'Carregando snapshot…'}
          <div style={{ marginTop: 5 }}>Biblioteca: {programming.ready ? 'carregada' : 'carregando'} · {programming.discoveryError ?? 'sem erro de descoberta'}</div>
        </div>
      </div>
    </section>
  )
}
